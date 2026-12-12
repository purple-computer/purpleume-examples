"""Runs a sample's server.py whose /token answers its own computer only.

That rule is there because the sample has no sign-in. Here the gate stands in
front: every visitor has a container and a room of their own for a few minutes,
and the gate limits how many can start. So this file lets the gate in and
gives the session its own room. Do not copy it into an application."""
import http.server
import os
import sys

sys.path.insert(0, os.getcwd())
import server  # noqa: E402  (the sample)


class Reachable(http.server.ThreadingHTTPServer):
    def __init__(self, address, handler):
        super().__init__(("0.0.0.0", address[1]), handler)


server.ThreadingHTTPServer = Reachable
server.from_this_computer = lambda address, headers: True
if hasattr(server, "ROOM"):
    server.ROOM = os.environ.get("DEMO_ROOM") or server.ROOM
server.main()
