import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, FolderGit2, RefreshCw } from 'lucide-react';
import { listRepos, readFolder, readRepo, tokenPageUrl, type GitRepo } from '../../lib/git/github';
import { slug } from '../../lib/git/notesFolder';
import { useGit, type GitActivity, type GitFolder } from '../../lib/git/useGitFolders';
import { Sheet } from './Sheet';
import '../../styles/git.css';

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'That did not work. Try again.');

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `on ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

function statusOf(folder: GitFolder | undefined, token: string, activity: GitActivity | undefined): string {
  if (!folder) return 'Send notes to a repository';
  if (activity?.busy) return `Sending notes to ${folder.repo}…`;
  if (activity?.error) return `Notes not sent to ${folder.repo}`;
  if (!token) return 'Add your token to send notes from here';
  return folder.syncedAt ? `Sent to ${folder.repo} ${ago(folder.syncedAt)}` : `Connected to ${folder.repo}`;
}

interface ProjectGitProps {
  projectId: string;
  projectName: string;
}

/** Shows where a project's notes go on GitHub, and opens the sheet to change that. */
export function ProjectGit({ projectId, projectName }: ProjectGitProps) {
  const git = useGit();
  const [open, setOpen] = useState(false);
  if (!git.enabled || !git.folders) return null;
  const folder = git.folders.find((f) => f.projectId === projectId);
  const activity = git.activity[projectId];
  return (
    <>
      <button type="button" className={`btn btn-sm git-status ${activity?.error ? 'has-error' : ''}`} onClick={() => setOpen(true)}>
        <FolderGit2 size={15} aria-hidden="true" />
        <span className="one-line" role="status">{statusOf(folder, git.token, activity)}</span>
      </button>
      {open && <GitSheet projectId={projectId} projectName={projectName} folder={folder} onClose={() => setOpen(false)} />}
    </>
  );
}

function GitSheet({ projectId, projectName, folder, onClose }: ProjectGitProps & { folder?: GitFolder; onClose: () => void }) {
  const { token } = useGit();
  const [editing, setEditing] = useState(false);
  const [newToken, setNewToken] = useState(false);
  return (
    <Sheet title="Notes in your repository" onClose={onClose}>
      <div className="settings-form">
        {!token || newToken ? (
          <TokenForm owner={folder?.repo.split('/')[0]} onDone={() => setNewToken(false)} />
        ) : folder && !editing ? (
          <Connected folder={folder} onEdit={() => setEditing(true)} onNewToken={() => setNewToken(true)} />
        ) : (
          <TargetForm
            projectId={projectId}
            projectName={projectName}
            folder={folder}
            onDone={() => setEditing(false)}
            onNewToken={() => setNewToken(true)}
          />
        )}
      </div>
    </Sheet>
  );
}

function TokenForm({ owner, onDone }: { owner?: string; onDone: () => void }) {
  const { setToken } = useGit();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="git-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await listRepos(value.trim());
          setToken(value.trim());
          onDone();
        } catch (err) {
          setError(messageOf(err));
          setBusy(false);
        }
      }}
    >
      <p>
        Your notes, highlights and AI conversations are saved as Markdown in a folder of your coding project, where your
        coding agents can read and check them.
      </p>
      <ol className="git-steps">
        <li>
          <a href={tokenPageUrl(owner)} target="_blank" rel="noreferrer">
            Make a token on GitHub <ExternalLink size={13} aria-hidden="true" />
          </a>
          . Under Repository access, choose “Only select repositories” and pick your coding projects.
        </li>
        <li>Paste it here.</li>
      </ol>
      <div className="field-group">
        <label htmlFor="github-token">GitHub token</label>
        <input
          id="github-token"
          type="password"
          className="text-input"
          placeholder="github_pat_..."
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <p className="field-hint">Kept only in this browser and sent only to GitHub. Add it on each device that should send notes.</p>
      </div>
      {error && <p className="git-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-lg" disabled={busy || !value.trim()}>
        {busy ? 'Checking…' : 'Continue'}
      </button>
    </form>
  );
}

interface TargetFormProps extends ProjectGitProps {
  folder?: GitFolder;
  onDone: () => void;
  onNewToken: () => void;
}

function TargetForm({ projectId, projectName, folder, onDone, onNewToken }: TargetFormProps) {
  const { token, connect } = useGit();
  const [repos, setRepos] = useState<GitRepo[]>([]);
  const [repo, setRepo] = useState(folder?.repo ?? '');
  const [path, setPath] = useState(folder?.folder ?? `smart-paper/${slug(projectName, 'notes')}`);
  const [branch, setBranch] = useState(folder?.branch ?? '');
  const [allowPublic, setAllowPublic] = useState(folder?.allowPublic ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    listRepos(token).then(
      (list) => active && setRepos(list),
      (err) => active && setError(messageOf(err))
    );
    return () => {
      active = false;
    };
  }, [token]);

  const target = { repo: readRepo(repo), folder: readFolder(path) };
  const isPublic = repos.some((r) => !r.isPrivate && r.repo.toLowerCase() === target.repo?.toLowerCase());
  return (
    <form
      className="git-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!target.repo) return setError('Write the repository as owner/name.');
        if (!target.folder) return setError('This folder name can’t be used.');
        setBusy(true);
        setError('');
        try {
          await connect(projectId, { repo: target.repo, folder: target.folder, branch: branch.trim(), allowPublic: isPublic && allowPublic });
          onDone();
        } catch (err) {
          setError(messageOf(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="field-group">
        <label htmlFor="git-repo">Repository of the coding project</label>
        <input
          id="git-repo"
          className="text-input"
          list="git-repos"
          placeholder="owner/name"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
        />
        <datalist id="git-repos">
          {repos.map((r) => (
            <option key={r.repo} value={r.repo}>
              {r.isPrivate ? 'Private' : 'Public'}
            </option>
          ))}
        </datalist>
      </div>
      {isPublic && (
        <label className="git-public">
          <input type="checkbox" checked={allowPublic} onChange={(e) => setAllowPublic(e.target.checked)} />
          <span>{target.repo} is public. Anyone may read my notes and conversations there.</span>
        </label>
      )}
      <div className="field-group">
        <label htmlFor="git-folder">Folder</label>
        <input id="git-folder" className="text-input" autoCapitalize="off" spellCheck={false} value={path} onChange={(e) => setPath(e.target.value)} />
      </div>
      <div className="field-group">
        <label htmlFor="git-branch">Branch</label>
        <input
          id="git-branch"
          className="text-input"
          placeholder="The repository’s main branch"
          autoCapitalize="off"
          spellCheck={false}
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
        />
        <p className="field-hint">Notes go straight to this branch in commits of their own, which don’t start builds.</p>
      </div>
      {error && <p className="git-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-lg" disabled={busy || !repo.trim() || (isPublic && !allowPublic)}>
        {busy ? 'Sending notes…' : 'Save and send notes'}
      </button>
      <div className="preview-btn-row">
        {folder && <button type="button" className="btn btn-sm" onClick={onDone}>Cancel</button>}
        <button type="button" className="btn btn-sm" onClick={onNewToken}>Use another token</button>
      </div>
    </form>
  );
}

function Connected({ folder, onEdit, onNewToken }: { folder: GitFolder; onEdit: () => void; onNewToken: () => void }) {
  const { activity, disconnect, sync } = useGit();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const { busy = false, error: failed } = activity[folder.projectId] ?? {};
  const url = `https://github.com/${folder.repo}/tree/${encodeURI(folder.branch || 'HEAD')}/${encodeURI(folder.folder)}`;
  const pointer = `Reading notes for this project are in ${folder.folder}/. Start with its README.md, which says how to use and check them.`;
  return (
    <div className="git-form">
      <p>
        {folder.syncedAt ? (
          <a href={url} target="_blank" rel="noreferrer">
            {folder.repo}/{folder.folder} <ExternalLink size={13} aria-hidden="true" />
          </a>
        ) : (
          `${folder.repo}/${folder.folder}`
        )}
        {folder.branch && ` on ${folder.branch}`}
      </p>
      {(failed || error) && <p className="git-error" role="alert">{failed?.message ?? error}</p>}
      {!failed && (
        <p className="field-hint" role="status">
          {busy ? 'Sending notes…' : folder.syncedAt ? `Sent ${ago(folder.syncedAt)}. ` : ''}
          New notes are sent a few minutes after you make them, while the app is open.
        </p>
      )}
      <div className="preview-btn-row">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void sync(folder.projectId)}>
          <RefreshCw size={14} />
          <span>Send now</span>
        </button>
        <button type="button" className="btn btn-sm" onClick={onEdit}>Change folder</button>
        {(failed?.problem === 'token' || failed?.problem === 'access') && (
          <button type="button" className="btn btn-sm" onClick={onNewToken}>Use another token</button>
        )}
      </div>
      <h3>For your coding agents</h3>
      <p className="field-hint">Add this line to the project’s CLAUDE.md or AGENTS.md, so that they know about the folder:</p>
      <blockquote className="git-pointer">{pointer}</blockquote>
      <div className="preview-btn-row">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            navigator.clipboard.writeText(pointer).then(
              () => setCopied(true),
              () => setError('Copying isn’t allowed here. Select the line instead.')
            )
          }
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          <span>{copied ? 'Copied' : 'Copy line'}</span>
        </button>
      </div>
      <h3>Stop sending</h3>
      <p className="field-hint">The folder stays in the repository. Notes you delete here also stay in its history.</p>
      <div className="preview-btn-row">
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => disconnect(folder.projectId).catch((err) => setError(messageOf(err)))}
        >
          Disconnect
        </button>
      </div>
    </div>
  );
}
