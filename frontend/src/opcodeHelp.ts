// CodeMirror side of the opcode helper: find the instruction at a position and show the hover card.
import type { EditorState, Extension } from '@codemirror/state';
import { EditorView, hoverTooltip, tooltips, type Tooltip } from '@codemirror/view';
import type { System } from './api';
import { lookup, matchedForms, parseLine, type Match } from './data/opcodes/match';
import type { CpuSet } from './data/opcodes/types';

export type Inspection = Match & { key: string; written: string };

// Large disassemblies: only look this far for widths, states and symbol definitions.
const WINDOW = 3000;

const slice = (state: EditorState, from: number, to: number) => state.sliceDoc(state.doc.line(from).from, state.doc.line(to).to).split('\n');

export function inspectAt(state: EditorState, pos: number, system: System, cpu: CpuSet, mnemonicOnly = false): (Inspection & { from: number; to: number }) | null {
  const line = state.doc.lineAt(pos);
  const parsed = parseLine(line.text, system);
  const column = pos - line.from;
  if (!parsed || column < parsed.from || column > (mnemonicOnly ? parsed.to : parsed.end)) return null;
  const before = slice(state, Math.max(1, line.number - WINDOW), line.number);
  // Only 6502 and 65816 need the whole file, to find where a symbol lives.
  const all = system === 'nes' || system === 'snes' ? slice(state, 1, Math.min(state.doc.lines, WINDOW)) : before;
  const match = lookup(cpu, system, parsed, before, all);
  if (!match) return null;
  return {
    ...match,
    written: line.text.slice(parsed.from, parsed.end),
    key: `${match.op.mnemonic}|${match.matched.join()}|${match.note ?? ''}`,
    from: line.from + parsed.from,
    to: line.from + parsed.to,
  };
}

export const FLAG_STYLE: Record<string, [label: string, className: string]> = {
  '*': ['affected', 'border-accent text-accent'], '0': ['cleared', 'border-bad text-bad'], '1': ['set', 'border-ok text-ok'],
  '-': ['unchanged', 'border-line text-muted'], '?': ['depends', 'border-warn text-warn'],
};

function node(tag: string, className: string, text?: string) {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  return el;
}

function card(found: Inspection, cpu: CpuSet, onDetails: () => void): HTMLElement {
  const { op } = found;
  const forms = matchedForms(found);
  const form = forms[0];
  const root = node('div', 'max-w-[340px] space-y-1 p-2 text-xs');
  root.setAttribute('role', 'tooltip');
  const title = node('div', 'flex items-baseline gap-2');
  title.append(node('strong', 'font-mono text-sm text-accent', op.mnemonic), node('span', 'text-muted', op.fullName));
  root.append(title, node('p', '', op.description));
  if (form) {
    root.append(node('div', 'font-mono', form.syntax));
    root.append(node('div', 'text-muted', `${form.bytes} bytes · ${form.cycles} cycles${forms.length > 1 ? ` · ${forms.length - 1} more possible` : ''}`));
    const flags = node('div', 'flex flex-wrap gap-1');
    cpu.flagNames.forEach((name, i) => {
      const value = form.flags[i] ?? '-';
      const badge = node('span', `rounded border px-1 font-mono ${FLAG_STYLE[value][1]}`, `${name}:${value === '*' ? '↕' : value}`);
      badge.title = FLAG_STYLE[value][0];
      flags.append(badge);
    });
    root.append(flags);
  }
  if (found.note) root.append(node('div', 'text-warn', found.note));
  const more = node('button', 'cursor-pointer underline', 'View full details');
  more.addEventListener('click', onDetails);
  root.append(more);
  return root;
}

export function opcodeTooltip(system: System, cpu: CpuSet, onDetails: (i: Inspection) => void): Extension {
  return [
    tooltips({ parent: document.body }),
    hoverTooltip((view, pos): Tooltip | null => {
      const found = inspectAt(view.state, pos, system, cpu, true);
      if (!found) return null;
      return { pos: found.from, end: found.to, above: true, create: () => ({ dom: card(found, cpu, () => onDetails(found)) }) };
    }, { hoverTime: 350, hideOnChange: true }),
    EditorView.baseTheme({
      '.cm-tooltip.cm-tooltip-hover': { background: 'var(--color-raised)', border: '1px solid var(--color-line)', borderRadius: '6px', color: 'var(--color-ink)' },
    }),
  ];
}
