"""Your functions, as the agent's model sees them and as your code runs them.

The data is made up and kept in memory. In your application each function
calls your own API. Two rules hold whatever the model asks for:

- The customer is the one the server signed in. No function takes a customer
  id from the model, so the conversation can never switch accounts.
- A booking happens only after a yes in a later turn: book_slot proposes,
  confirm_booking books what was proposed before the customer's last words.
"""

from __future__ import annotations

import re
import threading
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Dict, List, Optional

# What the model may call. Strict schemas, and no customer id anywhere.
TOOLS: List[Dict[str, Any]] = [
    {"type": "function", "function": {
        "name": "lookup_order",
        "description": "Status and delivery date of one of the customer's orders.",
        "parameters": {"type": "object", "additionalProperties": False, "required": ["order_id"],
                       "properties": {"order_id": {"type": "string", "description": "Like A-1001"}}}}},
    {"type": "function", "function": {
        "name": "list_slots",
        "description": "Free appointment slots, at most five, from the given day on.",
        "parameters": {"type": "object", "additionalProperties": False, "required": [],
                       "properties": {"day": {"type": "string", "description": "YYYY-MM-DD; empty for the next free ones"}}}}},
    {"type": "function", "function": {
        "name": "book_slot",
        "description": "Propose a slot. It is not booked yet: read the slot back and ask the customer to confirm.",
        "parameters": {"type": "object", "additionalProperties": False, "required": ["slot_id"],
                       "properties": {"slot_id": {"type": "string", "description": "An id from list_slots"}}}}},
    {"type": "function", "function": {
        "name": "confirm_booking",
        "description": "Book the proposed slot. Only after the customer said yes to it.",
        "parameters": {"type": "object", "additionalProperties": False, "required": [], "properties": {}}}},
    {"type": "function", "function": {
        "name": "transfer_to_person",
        "description": "Hand the call to a member of staff, when the customer asks for one.",
        "parameters": {"type": "object", "additionalProperties": False, "required": [], "properties": {}}}},
]

ORDER_ID = re.compile(r"^[A-Z]-\d{4}$")
SLOT_ID = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")


class FunctionError(Exception):
    """A refusal the model can read and explain: a short code and a sentence."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass
class Shop:
    """Made-up orders and slots. Shared by every conversation of the process.

    The dates count from today, so that there is always something to book:
    slots at 10:00 and 14:00 on each of the next 14 days.
    """

    today: date = field(default_factory=date.today)
    orders: Dict[str, Dict[str, str]] = field(init=False)
    slots: Dict[str, Optional[str]] = field(init=False)  # slot id -> customer who booked it
    lock: threading.Lock = field(default_factory=threading.Lock)

    def __post_init__(self) -> None:
        def day(n: int) -> str:
            return (self.today + timedelta(days=n)).isoformat()

        self.orders = {
            "A-1001": {"customer": "cus_1001", "status": "shipped", "delivery": day(2), "item": "Walnut desk"},
            "A-1002": {"customer": "cus_1001", "status": "preparing", "delivery": day(6), "item": "Desk lamp"},
            "A-2001": {"customer": "cus_2002", "status": "delivered", "delivery": day(-8), "item": "Office chair"},
        }
        self.slots = {"%sT%s" % (day(n), time): None for n in range(1, 15) for time in ("10:00", "14:00")}
        self.slots[day(2) + "T14:00"] = "cus_2002"


class Functions:
    """The functions of one conversation, bound to its signed-in customer."""

    def __init__(self, shop: Shop, customer_id: str) -> None:
        self.shop, self.customer_id = shop, customer_id
        self.turn = 0  # the agent counts the customer's utterances
        self.pending: Optional[Dict[str, Any]] = None  # {"slot": ..., "turn": ...}

    def call(self, name: str, args: Dict[str, Any]) -> Dict[str, Any]:
        """Runs one function. Raises FunctionError for anything it refuses."""
        if not isinstance(args, dict):
            raise FunctionError("invalid_arguments", "Arguments must be an object.")
        if name == "lookup_order":
            return self.lookup_order(args.get("order_id"))
        if name == "list_slots":
            return self.list_slots(args.get("day") or "")
        if name == "book_slot":
            return self.book_slot(args.get("slot_id"))
        if name == "confirm_booking":
            return self.confirm_booking()
        if name == "transfer_to_person":
            return {"status": "transferring"}
        raise FunctionError("unknown_function", "There is no function %r." % name)

    def lookup_order(self, order_id: Any) -> Dict[str, Any]:
        order_id = str(order_id or "").strip().upper()
        if not ORDER_ID.match(order_id):
            raise FunctionError("invalid_order_id", "Order numbers look like A-1001.")
        order = self.shop.orders.get(order_id)
        # Another customer's order is reported like a missing one.
        if order is None or order["customer"] != self.customer_id:
            raise FunctionError("order_not_found", "No order %s on this account." % order_id)
        return {"order_id": order_id, "item": order["item"], "status": order["status"], "delivery": order["delivery"]}

    def list_slots(self, day: str) -> Dict[str, Any]:
        if day and not re.match(r"^\d{4}-\d{2}-\d{2}$", day):
            raise FunctionError("invalid_day", "Days look like 2026-12-10.")
        with self.shop.lock:
            free = sorted(s for s, who in self.shop.slots.items() if who is None and s[:10] >= day)
        return {"slots": free[:5]}

    def book_slot(self, slot_id: Any) -> Dict[str, Any]:
        slot_id = str(slot_id or "").strip()
        if not SLOT_ID.match(slot_id) or slot_id not in self.shop.slots:
            raise FunctionError("unknown_slot", "That slot does not exist; call list_slots.")
        with self.shop.lock:
            if self.shop.slots[slot_id] is not None:
                raise FunctionError("slot_taken", "That slot is taken; offer another one.")
        self.pending = {"slot": slot_id, "turn": self.turn}
        return {"status": "needs_confirmation", "slot": slot_id,
                "say": "Read the day and time back and ask the customer to confirm."}

    def confirm_booking(self) -> Dict[str, Any]:
        # The yes must come in a turn after the proposal: the model cannot
        # propose and confirm in one breath.
        if self.pending is None or self.pending["turn"] >= self.turn:
            raise FunctionError("not_confirmed", "Propose a slot with book_slot and wait for the customer's yes.")
        slot_id = self.pending["slot"]
        with self.shop.lock:
            if self.shop.slots.get(slot_id) is not None:
                self.pending = None
                raise FunctionError("slot_taken", "That slot was taken meanwhile; offer another one.")
            self.shop.slots[slot_id] = self.customer_id
        self.pending = None
        return {"status": "booked", "slot": slot_id}
