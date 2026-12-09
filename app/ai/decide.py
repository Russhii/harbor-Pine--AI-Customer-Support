import asyncio
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from app.ai.agent import write_reply_async
from app.ai.classifier import classify_async
from app.ai.rules import CUSTOMER_STEPS, resolve_issue
from app.ai.schemas import AgentReply, Classification, Decision


def _escalate(
    classification: Classification, reason: str, proposed_action: str | None = None
) -> Decision:
    return Decision(
        action="escalate",
        section=classification.section,
        reply=classification.acknowledgement,
        reason=reason,
        proposed_action=proposed_action,
    )


def _finalize_decision(classification: Classification, answer: AgentReply) -> Decision:
    if answer.action == "escalate":
        return _escalate(classification, answer.reasoning)
    if not answer.enough_information:
        return _escalate(classification, "The knowledge base does not answer this")
    if answer.issue:
        step = resolve_issue(answer.issue)
        if step not in CUSTOMER_STEPS:
            return _escalate(classification, f"Next step: {step}", proposed_action=step)
    if answer.promises_an_action:
        return _escalate(classification, "The reply promises an action")

    return Decision(
        action="reply",
        section=classification.section,
        reply=answer.reply,
        reason=answer.reasoning,
    )


class _DecisionState(TypedDict):
    thread: str
    has_attachments: bool
    classification: Classification | None
    answer: AgentReply | None
    decision: Decision | None


async def _classify_node(state: _DecisionState) -> dict:
    classification = await classify_async(state["thread"])
    return {"classification": classification}


def _route_after_classify(state: _DecisionState) -> str:
    if state["has_attachments"] or state["classification"].needs_human:
        return "escalate_early"
    return "write_reply"


def _escalate_early_node(state: _DecisionState) -> dict:
    classification = state["classification"]
    reason = "The email has attachments" if state["has_attachments"] else classification.reason
    return {"decision": _escalate(classification, reason)}


async def _write_reply_node(state: _DecisionState) -> dict:
    answer = await write_reply_async(state["thread"], state["classification"].section)
    return {"answer": answer}


def _finalize_node(state: _DecisionState) -> dict:
    return {"decision": _finalize_decision(state["classification"], state["answer"])}


_builder = StateGraph(_DecisionState)
_builder.add_node("classify", _classify_node)
_builder.add_node("escalate_early", _escalate_early_node)
_builder.add_node("write_reply", _write_reply_node)
_builder.add_node("finalize", _finalize_node)
_builder.add_edge(START, "classify")
_builder.add_conditional_edges(
    "classify",
    _route_after_classify,
    {"escalate_early": "escalate_early", "write_reply": "write_reply"},
)
_builder.add_edge("escalate_early", END)
_builder.add_edge("write_reply", "finalize")
_builder.add_edge("finalize", END)
decision_graph = _builder.compile()


async def decide_async(thread: str, has_attachments: bool = False) -> Decision:
    """Run the LangGraph decision pipeline for one email thread."""
    result = await decision_graph.ainvoke(
        {
            "thread": thread,
            "has_attachments": has_attachments,
            "classification": None,
            "answer": None,
            "decision": None,
        }
    )
    return result["decision"]


def decide(thread: str, has_attachments: bool = False) -> Decision:
    """Synchronous wrapper for callers such as the Gmail poller."""
    return asyncio.run(decide_async(thread, has_attachments=has_attachments))
