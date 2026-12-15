"""Cooperative stopping for one claimed job, including searches without incumbents."""

import logging
from collections.abc import Callable
from contextlib import contextmanager
from contextvars import ContextVar
from threading import Event, Thread

from ortools.sat.python import cp_model
from sqlalchemy.exc import SQLAlchemyError

logger = logging.getLogger(__name__)
STOP_POLL_SECONDS = 2.0


class OptimizationStopped(Exception):
    """The job was stopped before the search could return a feasible plan."""


class _StopMonitor:
    def __init__(self):
        self.requested = Event()
        self.interrupted = Event()
        self.solver: cp_model.CpSolver | None = None


_current: ContextVar[_StopMonitor | None] = ContextVar("optimization_stop", default=None)


@contextmanager
def watch_for_stop(check: Callable[[], bool]):
    monitor = _StopMonitor()
    done = Event()

    def poll():
        while not done.wait(STOP_POLL_SECONDS):
            if not monitor.requested.is_set():
                try:
                    if check():
                        monitor.requested.set()
                except SQLAlchemyError:
                    logger.exception("Could not check the optimization stop request")
            solver = monitor.solver
            if solver is not None and monitor.requested.is_set():
                # Retry if the first signal arrived just before solve() started.
                monitor.interrupted.set()
                solver.stop_search()

    thread = Thread(target=poll, name="optimization-stop", daemon=True)
    thread.start()
    token = _current.set(monitor)
    try:
        yield monitor.interrupted
    finally:
        _current.reset(token)
        done.set()
        thread.join()


def check_stop():
    monitor = _current.get()
    if monitor and monitor.requested.is_set():
        monitor.interrupted.set()
        raise OptimizationStopped


@contextmanager
def interruptible_search(solver: cp_model.CpSolver):
    monitor = _current.get()
    if monitor is None:
        yield
        return
    check_stop()
    monitor.solver = solver
    try:
        yield
    finally:
        monitor.solver = None
