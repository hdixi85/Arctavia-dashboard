'use client';
import { useState } from 'react';
import { ProjectForm, emptyProject } from '@/components/ProjectForm';
export function NewProjectButton({ kind }: { kind: 'futo' | 'asztalon' }) {
  const [open, setOpen] = useState(false);
  return (<>
    <button className="btn small primary" onClick={() => setOpen(true)} data-testid="new-project">+ Új</button>
    {open && <ProjectForm kind={kind} initial={emptyProject} onClose={() => setOpen(false)} />}
  </>);
}
