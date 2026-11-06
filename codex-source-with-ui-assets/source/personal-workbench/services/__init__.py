"""Service layer shared by UI routes and capability handlers.

The point of this package: one implementation per write path. `server.py`
(HTTP routes used by the browser) and `control/handlers.py` (capabilities used
by the agent) both call these functions, so validation, event journaling and
undo semantics cannot drift apart.

Functions take an open sqlite3 connection and never open their own: the caller
owns the transaction, and the caller decides whether a dry run happened at all.
"""