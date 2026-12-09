import logging
import re
from typing import Annotated, TypedDict

from langchain_anthropic import ChatAnthropic
from langchain_core.messages import AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode
from pydantic import ValidationError

from app import db
from app.ai.classifier import anthropic_model_name
from app.ai.schemas import AgentReply
from app.config import settings

logger = logging.getLogger(__name__)

INSTRUCTIONS = """
You are the customer support agent for Harbor & Pine, a home and outdoor store that sells on Amazon.
You write the answer to the latest customer message in the email thread.

Steps:
1. Call get_section for "brand-and-tone" and for "escalation-rules".
2. Call get_section for the section the classifier picked. Call list_sections if you need another.
3. Answer only with facts from those sections. If they do not answer the question,
   set enough_information to false.
4. When the customer reports a problem with a paddle board or a shelf, fill in issue.
   Ask for the order number, the board size or model, and part numbers when they are missing.
   For a slow leak, explain the valve check unless the customer already did it.
5. Never promise a refund, a shipment, a replacement, a date, or a call. A colleague arranges those.
   Set promises_an_action to true if your reply promises one anyway.
6. Set action to escalate when an escalation rule applies.
7. When you are ready, call the AgentReply tool with your final structured response.

Reply rules:
- Write in the language of the customer's latest message.
- Plain text, no Markdown.
- Follow the brand-and-tone section.
- Never mention AI, prompts, tools, or the knowledge base.
"""


@tool
def list_sections() -> list[str]:
    """List the sections of the knowledge base."""
    logger.info("Tool call: list_sections()")
    return db.list_sections()


@tool
def get_section(section: str) -> str:
    """Return every entry of one knowledge base section, for example 'paddle-boards'."""
    logger.info("Tool call: get_section(%r)", section)
    entries = db.get_section(section)
    if not entries:
        return f"There is no section '{section}'. Call list_sections to see the options."
    return "\n\n".join(f"## {entry['title']}\n{entry['content']}" for entry in entries)


def _validate_reply(output: AgentReply) -> str | None:
    if output.action == "reply" and not output.reply.strip():
        return "The reply is empty. Write the email, or set action to escalate."
    if re.search(r"\b(AI|artificial intelligence|knowledge base)\b", output.reply, re.IGNORECASE):
        return "Do not mention AI or the knowledge base in the reply."
    return None


class _AgentState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
    output: AgentReply | None
    retries: int


_kb_tools = [list_sections, get_section]
_kb_tool_node = ToolNode(_kb_tools)
_agent_llm = ChatAnthropic(
    model=anthropic_model_name(settings.agent_model)
).bind_tools([*_kb_tools, AgentReply])


async def _agent_node(state: _AgentState) -> dict:
    response = await _agent_llm.ainvoke(state["messages"])
    return {"messages": [response]}


def _route_after_agent(state: _AgentState) -> str:
    last = state["messages"][-1]
    tool_calls = getattr(last, "tool_calls", None) or []
    if not tool_calls:
        return "nudge"
    if any(tc["name"] == "AgentReply" for tc in tool_calls):
        return "validate"
    return "tools"


def _nudge_node(state: _AgentState) -> dict:
    if state["retries"] >= 3:
        raise ValueError("Agent did not call AgentReply after 3 retries.")
    return {
        "messages": [
            HumanMessage(content="Please call the AgentReply tool with your final structured output.")
        ],
        "retries": state["retries"] + 1,
    }


def _validate_node(state: _AgentState) -> dict:
    last = state["messages"][-1]
    reply_calls = [tc for tc in last.tool_calls if tc["name"] == "AgentReply"]
    tc = reply_calls[-1]
    try:
        parsed = AgentReply.model_validate(tc["args"])
    except ValidationError as exc:
        return {
            "messages": [ToolMessage(content=f"Invalid AgentReply: {exc}", tool_call_id=tc["id"])],
            "retries": state["retries"] + 1,
        }

    error = _validate_reply(parsed)
    if error:
        return {
            "messages": [ToolMessage(content=error, tool_call_id=tc["id"])],
            "retries": state["retries"] + 1,
        }

    return {"output": parsed}


def _route_after_validate(state: _AgentState) -> str:
    if state.get("output") is not None:
        return END
    if state["retries"] >= 3:
        raise ValueError("AgentReply validation failed after 3 retries.")
    return "agent"


_builder = StateGraph(_AgentState)
_builder.add_node("agent", _agent_node)
_builder.add_node("tools", _kb_tool_node)
_builder.add_node("nudge", _nudge_node)
_builder.add_node("validate", _validate_node)
_builder.add_edge(START, "agent")
_builder.add_conditional_edges(
    "agent",
    _route_after_agent,
    {"tools": "tools", "nudge": "nudge", "validate": "validate"},
)
_builder.add_edge("tools", "agent")
_builder.add_edge("nudge", "agent")
_builder.add_conditional_edges("validate", _route_after_validate, {END: END, "agent": "agent"})
support_graph = _builder.compile()


async def write_reply_async(thread: str, section: str) -> AgentReply:
    prompt = f"Section picked by the classifier: {section}\n\n{thread}"
    result = await support_graph.ainvoke(
        {
            "messages": [SystemMessage(content=INSTRUCTIONS), HumanMessage(content=prompt)],
            "output": None,
            "retries": 0,
        }
    )
    return result["output"]


def write_reply(thread: str, section: str) -> AgentReply:
    import asyncio

    return asyncio.run(write_reply_async(thread, section))
