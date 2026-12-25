import { indentWithTab } from '@codemirror/commands';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { closeHoverTooltips, EditorView, hasHoverTooltips, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { useEffect, useRef } from 'react';
import type { System } from '../api';
import { languageFor } from '../asm';
import type { CpuSet } from '../data/opcodes/types';
import { inspectAt, opcodeTooltip, type Inspection } from '../opcodeHelp';

type Props = {
  file: string;
  text: string;
  system: System;
  readOnly?: boolean;
  /** Changing the object jumps to that line, even if it is the same line again. */
  goto?: { line: number };
  onChange?: (text: string) => void;
  onSave?: () => void;
  onBuild?: () => void;
  /** Opcode data for this console; omit to switch the helper off. */
  cpu?: CpuSet | null;
  tooltips?: boolean;
  onInspect?: (found: Inspection) => void;
  onDetails?: (found: Inspection) => void;
  onToggleTooltips?: () => void;
  onToggleHelper?: () => void;
  /** The word the user just clicked. */
  onWord?: (word: string) => void;
};

export function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const latest = useRef(props);
  latest.current = props;
  const { file, system, readOnly, text, goto, cpu, tooltips } = props;
  // Swapped in place, so toggling never rebuilds the editor or loses undo history.
  const hover = useRef(new Compartment());
  const assembly = /\.(s|asm|inc)$/i.test(file);

  // One editor per file: undo history never leaks across files.
  useEffect(() => {
    const run = (fn?: () => void) => () => (fn?.(), true);
    view.current = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: latest.current.text,
        extensions: [
          // Highest precedence: basicSetup also binds some of these keys.
          Prec.highest(keymap.of([
            { key: 'Mod-s', run: () => run(latest.current.onSave)() },
            { key: 'Mod-Enter', run: () => run(latest.current.onBuild)() },
            { key: 'Alt-t', run: () => run(latest.current.onToggleTooltips)() },
            { key: 'Alt-p', run: () => run(latest.current.onToggleHelper)() },
            // Only swallow Escape when there is a tooltip to close.
            { key: 'Escape', run: (v) => hasHoverTooltips(v.state) && (v.dispatch({ effects: closeHoverTooltips }), true) },
            indentWithTab,
          ])),
          hover.current.of([]),
          basicSetup,
          oneDark,
          languageFor(file, system),
          EditorState.readOnly.of(!!readOnly),
          EditorView.contentAttributes.of({ 'aria-label': `${readOnly ? 'Read-only view' : 'Editor'}: ${file}` }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange?.(u.state.doc.toString());
            if (latest.current.onWord && u.transactions.some((t) => t.isUserEvent('select.pointer'))) {
              const range = u.state.wordAt(u.state.selection.main.head);
              if (range) latest.current.onWord(u.state.sliceDoc(range.from, range.to));
            }
            // Follow the cursor on clicks, keyboard moves and typing.
            const { cpu, onInspect } = latest.current;
            if (assembly && cpu && onInspect && (u.selectionSet || u.docChanged) && u.view.hasFocus) {
              const found = inspectAt(u.state, u.state.selection.main.head, system, cpu);
              if (found) onInspect(found);
            }
          }),
        ],
      }),
    });
    return () => view.current?.destroy();
  }, [file, system, readOnly]);

  useEffect(() => {
    // Touch screens have no hover: a tap moves the cursor and fills the panel instead.
    const enabled = assembly && cpu && tooltips && !matchMedia('(hover: none)').matches;
    view.current?.dispatch({
      effects: hover.current.reconfigure(enabled ? opcodeTooltip(system, cpu, (found) => latest.current.onDetails?.(found)) : []),
    });
  }, [file, system, readOnly, cpu, tooltips]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);

  useEffect(() => {
    const v = view.current;
    if (!v || !goto) return;
    const line = v.state.doc.line(Math.min(Math.max(goto.line, 1), v.state.doc.lines));
    v.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
    v.focus();
  }, [goto, file]);

  return <div ref={host} className="min-h-0 flex-1 overflow-hidden" />;
}
