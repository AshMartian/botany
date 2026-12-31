"""Local game tools for a restricted Hermes profile. No shell or JavaScript tool."""
import http.client
import json
import os
from pathlib import Path
import socket
from typing import Literal
from mcp.server.fastmcp import FastMCP, Image

DATA = Path(os.environ.get('TERRAFORM_AGENT_DATA', str(Path.home() / '.local/share/terraform-colony-agent')))
mcp = FastMCP('terraform')


class LocalConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        try:
            self.sock.connect(str(DATA / 'control.sock'))
        except OSError as error:
            raise RuntimeError('The local game controller is not ready. This is a service-readiness failure, not a missing game item or model binary. Wait for terraform-colony-player readiness.') from error


def call(payload):
    connection = LocalConnection('localhost', timeout=180)
    try:
        connection.request('POST', '/command', json.dumps(payload), {'Content-Type': 'application/json'})
        response = connection.getresponse()
        result = json.loads(response.read())
        if response.status >= 400 or 'error' in result:
            raise RuntimeError(result.get('error', 'Local player command failed'))
        return result
    finally:
        connection.close()


@mcp.tool()
def colony_observe(focus: str = '') -> dict:
    """Read the actual shared world, own pack, objective, performance and current clickable refs. Optional focus filters control names. No action is performed."""
    return call({'command': 'observe', 'focus': focus})


@mcp.tool()
def colony_act(action: Literal['key', 'hold', 'click', 'fill', 'ground', 'hold_mouse', 'drag', 'scroll', 'inspect', 'wait', 'checkpoint', 'reload'],
               key: str = '', ms: int = 1000, ref: str = '', x: float = 0, y: float = 0,
               dx: float = 0, dy: float = 0, id: str = '', seconds: float = 1, text: str = '') -> dict:
    """Use normal player input. hold: WASD/Space or E/F/Q for 50-3000ms. hold_mouse: normal left-button work at screen x/y, max3000ms, only in the outpost. fill: current input ref plus short text. Digit0-Digit9 select hotbar slots. key: N manage, B build, T operations, M atlas, I inventory, Escape. click: latest observe ref. ground: screen pixel inside outpost. drag: right mouse camera pan (max500px). inspect: nearby building ID, read-only for others. scroll: ref and dy max600px. wait: max15s. checkpoint: save plus screenshot; reload: normal saved rejoin. Observe again after acting. No grants, teleports, simulated ticks or save edits."""
    return call({'command': 'act', **locals()})


@mcp.tool()
def colony_walk_to(x: float, z: float, seconds: float = 15) -> dict:
    """Walk toward a GLOBAL map x/z destination using feedback and real WASD, without screenshots. Runs at most20seconds, stops on arrival or repeated obstruction, and returns actual position/distance. No teleport or simulation acceleration. Return from drone/menus first. Example outpost goal: x4256,z3744. Repeat after observing progress; choose another waypoint if blocked."""
    return call({'command': 'walk_to', **locals()})


@mcp.tool()
def colony_screenshot() -> Image:
    """Optionally capture the current live 3D view as a local image. Use for visual audit with a vision-capable model or human review, not for routine movement. The current LFM text model cannot interpret pixels; use structured state for normal play."""
    result = call({'command':'screenshot'})
    return Image(path=str(DATA / 'evidence' / result['image']))


@mcp.tool()
def colony_report(category: Literal['resource-shortage', 'unavailable-action', 'stalled', 'performance', 'rendering', 'persistence', 'unknown'],
                  observed: str, hypothesis: str = '') -> dict:
    """Record a reproducible problem locally with screenshot/state. State what happened separately from a tentative explanation. This queues evidence for future development sessions, without sending messages or spending cloud credits."""
    return call({'command': 'report', **locals()})


if __name__ == '__main__':
    mcp.run(transport='stdio')
