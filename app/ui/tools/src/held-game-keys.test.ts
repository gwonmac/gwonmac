/**
 * What the game sees of a held key when chat opens, and of a held arrow. The player can bind
 * movement to any key, so the rule is not about W, A, S and D.
 */
import { beforeEach, describe, expect, it } from 'vitest';
// The production owner, exercised with trusted-looking events.
// eslint-disable-next-line no-restricted-imports
import { installGameInput } from '../../../renderer/input';

const canvas = document.createElement('canvas');
canvas.tabIndex = 0;
const chat = document.createElement('input');
document.body.append(canvas, chat);
/** Every key event the host made for the canvas or the chat field. */
const made: string[] = [];
installGameInput({ canvas, textInputs: new Set([chat]), log() {} });
for (const target of [canvas, chat]) {
  for (const type of ['keydown', 'keyup'] as const) {
    target.addEventListener(type, event => {
      if (!event.isTrusted) made.push(`${target === canvas ? 'canvas' : 'chat'} ${type} ${(event as KeyboardEvent).code}`);
    });
  }
}

function key(target: Element, type: 'keydown' | 'keyup', code: string, repeat = false) {
  const named = /^(?:Key|Digit)(.)$/u.exec(code)?.[1]?.toLowerCase();
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key: named ?? code.replace(/Left$/u, ''), repeat,
    shiftKey: code === 'ShiftLeft' && type === 'keydown' });
  Object.defineProperty(event, 'isTrusted', { value: true });
  target.dispatchEvent(event);
}

beforeEach(() => {
  window.dispatchEvent(new Event('blur'));
  chat.blur();
  canvas.focus();
  made.length = 0;
});

describe('a held game key', () => {
  it.each(['KeyW', 'KeyQ', 'KeyE', 'ArrowUp', 'KeyR', 'Numpad8'])('%s ends when chat opens', code => {
    key(canvas, 'keydown', code);
    chat.focus();
    expect(made).toEqual([`canvas keyup ${code}`]);
  });

  it.each(['Enter', 'NumpadEnter', 'Escape', 'ShiftLeft'])('%s stays held when chat opens', code => {
    key(canvas, 'keydown', code);
    chat.focus();
    expect(made).toEqual([]);
  });

  it('an arrow that moves the character is one press, and in chat each repeat is a new one', () => {
    key(canvas, 'keydown', 'ArrowUp');
    key(canvas, 'keydown', 'ArrowUp', true);
    expect(made).toEqual([]);
    key(canvas, 'keyup', 'ArrowUp');
    chat.focus();
    key(chat, 'keydown', 'ArrowUp');
    key(chat, 'keydown', 'ArrowUp', true);
    expect(made).toEqual(['chat keyup ArrowUp']);
  });
});
