import { FileCode2, FilePlus2, FileUp, FileBox, FolderPlus, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { FileInfo, Project, System } from '../api';

export const isBinary = (name: string) => /\.(bin|chr|png|nes|sfc|smc|gb|gbc|gba|sav|z64|v64|nds|3dsx|cia|vb|dol|rpx|wuhb|nro)$/i.test(name);

type FilesProps = {
  projects: Project[];
  project: Project | null;
  system: System;
  files: FileInfo[];
  current: string;
  onProject: (name: string) => void;
  onNewProject: () => void;
  onDeleteProject: () => void;
  onOpen: (file: string) => void;
  onNewFile: () => void;
  onUpload: (files: FileList) => void;
  onDeleteFile: (file: string) => void;
};

export function Files(p: FilesProps) {
  const upload = useRef<HTMLInputElement>(null);
  return (
    <section className="panel h-full" aria-label="Project files">
      <div className="panel-title">
        <span>Files</span>
        <span className="flex gap-1">
          <button className="btn px-2 py-0.5" title="New project" aria-label="New project" onClick={p.onNewProject}><FolderPlus size={14} /></button>
          <button className="btn px-2 py-0.5" title="New file" aria-label="New file" disabled={!p.project} onClick={p.onNewFile}><FilePlus2 size={14} /></button>
          <button className="btn px-2 py-0.5" title="Add files (assets)" aria-label="Add files" disabled={!p.project} onClick={() => upload.current?.click()}><FileUp size={14} /></button>
          <button className="btn px-2 py-0.5" title="Delete project" aria-label="Delete project" disabled={!p.project} onClick={p.onDeleteProject}><Trash2 size={14} /></button>
        </span>
        <input ref={upload} type="file" multiple hidden onChange={(e) => { if (e.target.files?.length) p.onUpload(e.target.files); e.target.value = ''; }} />
      </div>
      {p.projects.length > 0 && (
        <select className="field m-2" aria-label="Project" value={p.project?.name ?? ''} onChange={(e) => p.onProject(e.target.value)}>
          <option value="" disabled>Choose a project</option>
          {p.projects.map((x) => <option key={x.name} value={x.name}>{x.name} ({x.system.toUpperCase()})</option>)}
        </select>
      )}
      <ul className="min-h-0 flex-1 overflow-auto pb-2">
        {p.files.map((f) => (
          <li key={f.name} className="group flex items-center">
            <button
              className={`flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left hover:bg-raised ${p.current === f.name ? 'bg-raised text-accent' : ''}`}
              aria-current={p.current === f.name}
              onClick={() => p.onOpen(f.name)}
            >
              {isBinary(f.name) ? <FileBox size={14} /> : <FileCode2 size={14} />}
              <span className="truncate">{f.name}</span>
            </button>
            <button className="px-2 text-muted opacity-0 hover:text-bad focus:opacity-100 group-hover:opacity-100 max-lg:opacity-100" aria-label={`Delete ${f.name}`} onClick={() => p.onDeleteFile(f.name)}>
              <Trash2 size={13} />
            </button>
          </li>
        ))}
      </ul>
      {!p.project && (
        <div className="flex flex-col items-start gap-2 p-3 text-muted">
          <p>No {p.system.toUpperCase()} project open.</p>
          <button className="btn" onClick={p.onNewProject}><FolderPlus size={14} /> Start from a template</button>
        </div>
      )}
    </section>
  );
}

export function Decompile({ busy, onRom }: { busy: boolean; onRom: (rom: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <section className="panel shrink-0 border-t border-line" aria-label="Decompile a ROM">
      <div className="panel-title">Decompile a ROM</div>
      <div
        className={`m-2 flex flex-col items-center gap-2 rounded-lg border border-dashed p-3 text-center transition-colors ${over ? 'border-accent bg-raised' : 'border-line'}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f && !busy) onRom(f);
        }}
      >
        <p className="text-muted">Drop a .nes, .sfc, .smc, .gb, .gbc or .gba file</p>
        <button className="btn" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} /> Choose ROM</button>
        <input ref={input} type="file" hidden accept=".nes,.sfc,.smc,.gb,.gbc,.gba" onChange={(e) => { const f = e.target.files?.[0]; if (f) onRom(f); e.target.value = ''; }} />
      </div>
    </section>
  );
}
