/**
 * Which held drags take the pointer lock: the client hides its cursor the tick
 * a press starts rotating the character portrait, and for no other left drag.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
// The production owners, exercised with trusted-looking events.
// eslint-disable-next-line no-restricted-imports
import { CLIENT_CURSOR_HIDDEN_EVENT } from '../../../renderer/cursor-refresh';
// eslint-disable-next-line no-restricted-imports
import { installGameInput } from '../../../renderer/input';

const WIDTH = 100;
let locked: Element | null = null;
let lockRequests = 0;
let refuse = false;
let cursorHidden: boolean | null = false;
/** What the client's canvas listeners received from the host. */
const sent: string[] = [];

const canvas = document.createElement('canvas');
document.body.append(canvas);
canvas.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, WIDTH);
canvas.requestPointerLock = () => {
  lockRequests += 1;
  if (refuse) return Promise.reject(new Error('refused'));
  locked = canvas;
  return Promise.resolve();
};
document.exitPointerLock = () => { locked = null; };
Object.defineProperty(document, 'pointerLockElement', { get: () => locked });
installGameInput({ canvas, log() {}, clientCursorHidden: () => cursorHidden });
for (const type of ['mousedown', 'mousemove', 'mouseup'] as const) {
  canvas.addEventListener(type, event => {
    if (!event.isTrusted) sent.push(`${type}:${event.button}:${event.buttons}:${event.clientX}`);
  });
}

function mouse(type: 'mousedown' | 'mousemove' | 'mouseup', button: number, clientX: number, movementX = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX, clientY: 50 });
  // The DOM harness has no movementX init member.
  Object.defineProperties(event, {
    isTrusted: { value: true }, movementX: { value: movementX }, movementY: { value: 0 },
  });
  canvas.dispatchEvent(event);
}
function clientHidesCursor() {
  cursorHidden = true;
  window.dispatchEvent(new Event(CLIENT_CURSOR_HIDDEN_EVENT));
}

beforeEach(() => {
  for (const button of [0, 1, 2]) mouse('mouseup', button, 50);
  locked = null;
  lockRequests = 0;
  refuse = false;
  cursorHidden = false;
  sent.length = 0;
});

describe('the pointer lock of a left drag', () => {
  it('holds the cursor while the client rotates the portrait, and frees it on release', () => {
    mouse('mousedown', 0, 50);
    expect(lockRequests).toBe(0);
    clientHidesCursor();
    expect(lockRequests).toBe(1);
    mouse('mousemove', 0, 50, 30);
    mouse('mouseup', 0, 50);
    expect(sent).toEqual(['mousemove:0:1:80']);
    expect(locked).toBeNull();
  });

  it('never releases and presses the button inside one rotation', () => {
    mouse('mousedown', 0, 50);
    clientHidesCursor();
    mouse('mousemove', 0, 50, -80);
    mouse('mousemove', 0, 50, 10);
    expect(sent).toEqual(['mousemove:0:1:0', 'mousemove:0:1:10']);
  });

  it.each([
    ['the cursor stays shown', () => {}],
    ['there is no cursor readout', () => { cursorHidden = null; }],
  ])('stays unlocked while %s', (_name, arrange) => {
    arrange();
    mouse('mousedown', 0, 50);
    mouse('mousemove', 0, 80, 30);
    mouse('mouseup', 0, 80);
    expect(lockRequests).toBe(0);
  });

  it('ignores a hide that comes long after the press or after its release', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    mouse('mousedown', 0, 50);
    now.mockReturnValue(1_400);
    clientHidesCursor();
    mouse('mouseup', 0, 50);
    cursorHidden = false;
    mouse('mousedown', 0, 50);
    mouse('mouseup', 0, 50);
    clientHidesCursor();
    now.mockRestore();
    expect(lockRequests).toBe(0);
  });

  it('goes on as a plain drag when the lock is refused', async () => {
    refuse = true;
    mouse('mousedown', 0, 50);
    clientHidesCursor();
    await Promise.resolve();
    await Promise.resolve();
    mouse('mousemove', 0, 60, 10);
    expect(sent).toEqual([]);
  });
});

describe('the pointer lock of a right drag', () => {
  it('still re-anchors, also after a left press', () => {
    mouse('mousedown', 0, 50);
    mouse('mousedown', 2, 50);
    clientHidesCursor();
    mouse('mousemove', 0, 50, -60);
    expect(lockRequests).toBe(1);
    expect(sent).toEqual(['mousemove:0:3:0', 'mouseup:2:1:0', 'mousedown:2:3:50', 'mousemove:0:3:40']);
  });
});
