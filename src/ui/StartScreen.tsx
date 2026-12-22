import type { ProjectListing } from "../platform";
import { AppLogo, Icon, NodeIcon } from "./icons";
import { useBranding } from "../branding";

type Kind = "project" | "tester" | "sequence";
/**
 * Shown when no configuration is open (at start-up and after File › Close): nothing is created
 * until the user chooses to create or open a project or tester configuration.
 */
interface Props {
  project: ProjectListing | null | undefined;   // undefined = still loading, null = no folder access
  tester: ProjectListing | null | undefined;
  sequence: ProjectListing | null | undefined;
  onNew: (kind: Kind) => void;
  onOpen: (kind: Kind) => void;
  onOpenFile: (kind: Kind, name: string) => void;
  onSample: () => void;
}

const RECENT = 6;
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

export function StartScreen({ project, tester, sequence, onNew, onOpen, onOpenFile, onSample }: Props) {
  const brand = useBranding();
  return (
    <div className="start" data-testid="start-screen">
      <div className="start-head">
        <AppLogo size={44} />
        <div>
          <h1>{brand.name}</h1>
          <p className="muted">Create or open a configuration to start.</p>
        </div>
      </div>
      <div className="start-cols">
        <Column kind="project" title="Project configuration" icon="project" listing={project}
          text="Camera models, hardware, frame information, faults and I2C monitoring of a project."
          onNew={onNew} onOpen={onOpen} onOpenFile={onOpenFile} />
        <Column kind="tester" title="Tester configuration" icon="tester" listing={tester}
          text="The bench set-up (modes, camera models, channels, bit files) for one project configuration."
          onNew={onNew} onOpen={onOpen} onOpenFile={onOpenFile} />
        <Column kind="sequence" title="Test sequence" icon="fusa" listing={sequence}
          text="The steps to run on a bench: power, measure, check frames and I2C, inject faults, ask the operator."
          onNew={onNew} onOpen={onOpen} onOpenFile={onOpenFile} />
      </div>
      <button className="btn btn-ghost start-sample" onClick={onSample}><Icon name="sample" size={15} />Open the sample project</button>
    </div>
  );
}

function Column({ kind, title, icon, text, listing, onNew, onOpen, onOpenFile }: {
  kind: Kind; title: string; icon: "project" | "tester" | "fusa"; text: string; listing: ProjectListing | null | undefined;
} & Pick<Props, "onNew" | "onOpen" | "onOpenFile">) {
  const files = [...(listing?.files ?? [])].sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0)).slice(0, RECENT);
  const label = kind === "project" ? "Project" : kind === "tester" ? "Tester" : "Sequence";
  return (
    <section className="card start-card" data-kind={kind}>
      <div className="start-card-head">
        <NodeIcon name={icon} size={28} />
        <div><h2>{title}</h2><p className="muted">{text}</p></div>
      </div>
      <div className="start-actions">
        <button className="btn btn-primary" onClick={() => onNew(kind)}><Icon name="plus" size={15} />New {label}</button>
        <button className="btn" onClick={() => onOpen(kind)}><Icon name="folder" size={15} />Open {label}…</button>
      </div>
      {listing && (
        <div className="start-recent">
          <div className="start-recent-title muted">{files.length ? "Recent in the folder" : `The folder has no ${kind === "sequence" ? "sequences" : "configurations"} yet`}</div>
          {files.map((f) => (
            <button key={f.name} className="start-file" onClick={() => onOpenFile(kind, f.name)} title={`Open ${f.name}`}>
              <NodeIcon name={icon} size={16} /><span className="start-file-name">{f.name}</span><span className="muted">{when(f.modified)}</span>
            </button>
          ))}
          <div className="start-dir muted" title={listing.dir}><Icon name="folder" size={12} />{listing.dir}</div>
        </div>
      )}
    </section>
  );
}
