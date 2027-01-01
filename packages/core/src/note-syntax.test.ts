import { describe, expect, it } from 'vitest';
import { leadingNotes } from './notes.js';

/** The notes above, or inside, the first line that holds `marker`. */
const notesIn = (text: string, marker: string, file = 'app/main.py'): string[] =>
  leadingNotes(text, text.split('\n').findIndex((line) => line.includes(marker)) + 1, undefined, file);

describe('a note in a file whose comments start with # (P437)', () => {
  it('reads the lines above, over a decorator of several lines', () => {
    const text = '# WHY: one order for each key;\n#   a retry gives the first.\n@app.post(\n    "/orders",\n)\n@logged\ndef place():\n    pass\n';
    expect(notesIn(text, 'def place')).toEqual(['WHY: one order for each key; a retry gives the first.']);
    expect(notesIn(text, '@app.post')).toEqual(['WHY: one order for each key; a retry gives the first.']);
  });

  it('reads the first paragraph of the description where no comment stands above', () => {
    const text = 'class Orders(\n    Base,\n):\n    """NOTE: kept in memory,\n    until a restart.\n\n    WHY: not read, it is further down.\n    """\n';
    expect(notesIn(text, 'class Orders')).toEqual(['NOTE: kept in memory, until a restart.']);
    expect(notesIn("def a(x: int):\n    r'''DECISION: raw.'''\n", 'def a')).toEqual(['DECISION: raw.']);
  });

  it('prefers the comment above to the description', () => {
    expect(notesIn('# WHY: above\ndef a():\n    """NOTE: inside"""\n', 'def a')).toEqual(['WHY: above']);
  });

  it('reads nothing of an untagged comment or description, of one a blank line away, or of a first statement that is no text', () => {
    expect(notesIn('# The handler.\ndef a():\n    """Reads it."""\n', 'def a')).toEqual([]);
    expect(notesIn('# WHY: far away\n\ndef a():\n    x = """NOTE: a value"""\n', 'def a')).toEqual([]);
  });

  it('takes # for no comment in any other file', () => {
    expect(notesIn('# WHY: no\nfunction a() {}\n', 'function a', 'src/a.ts')).toEqual([]);
    expect(notesIn('// WHY: yes\nfunction a() {}\n', 'function a', 'src/a.ts')).toEqual(['WHY: yes']);
  });
});
