import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useAugDeckStore } from '../state/store';
import { CwdField } from './CwdField';
import { GroupField, resolveGroupChoice } from './GroupField';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';
import type { ShellController } from './useShellController';

function Modal({
  title,
  testId,
  onClose,
  children,
}: {
  title: string;
  testId: string;
  onClose: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-label={title}
        data-testid={testId}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function NewSessionModal({ controller }: { controller: ShellController }): JSX.Element {
  const [cwd, setCwd] = useState('');
  const [name, setName] = useState('');
  const [resume, setResume] = useState('');
  const [group, setGroup] = useState(() => useShellStore.getState().newSessionGroup);
  const error = useShellStore((s) => s.createError);
  const creating = useShellStore((s) => s.creating);
  const close = useShellStore((s) => s.closeDialog);
  const ref = useRef<HTMLInputElement>(null);
  const services = useShellServices();
  const trimmedResume = resume.trim();
  const lookups = useAugDeckStore((s) => s.lookups);
  const lookup: string | null | 'searching' | undefined =
    trimmedResume === ''
      ? undefined
      : lookups.has(trimmedResume)
        ? lookups.get(trimmedResume)
        : 'searching';

  useEffect(() => ref.current?.focus(), []);

  // Ask the daemon where the conversation lives; the operator should not retype what it knows.
  useEffect(() => {
    if (trimmedResume === '' || lookups.has(trimmedResume)) return;
    const timer = setTimeout(
      () => services.send('session.lookup', { resume: trimmedResume, reqId: trimmedResume }),
      350,
    );
    return () => clearTimeout(timer);
  }, [trimmedResume, lookups, services]);

  return (
    <Modal title="new session" testId="new-session-modal" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          controller.createSession(cwd, name, resume, resolveGroupChoice(group, controller.groups));
        }}
      >
        <label>
          cwd
          <CwdField
            value={cwd}
            onChange={setCwd}
            inputRef={ref}
            placeholder={typeof lookup === 'string' ? lookup : '/abs/path'}
          />
        </label>
        <label>
          name
          <input
            name="name"
            aria-label="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="optional"
          />
        </label>
        <label>
          group
          <GroupField value={group} onChange={setGroup} />
        </label>
        <label>
          resume
          <input
            name="resume"
            aria-label="resume session id"
            value={resume}
            onChange={(e) => setResume(e.target.value)}
            placeholder="optional — claude session id"
          />
        </label>
        {resume.trim() === '' ? null : (
          <p className="modal-hint" data-testid="resume-hint">
            {lookup === 'searching'
              ? 'looking for that conversation…'
              : lookup === null
                ? 'unknown conversation on this machine — give a cwd below'
                : `found in ${lookup} · continues it here. If it is still open elsewhere, both keep running.`}
          </p>
        )}
        {error === null ? null : (
          <p className="modal-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={close}>
            cancel
          </button>
          <button type="submit" disabled={creating}>
            {creating ? 'creating…' : 'create'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * The only way to create an empty group (C6 2.2.0). Same `GroupField` as the session modal, so a
 * name that already exists resolves to that group instead of a lookalike -- `group.create` is
 * idempotent by name anyway (C1).
 */
export function NewGroupModal({ controller }: { controller: ShellController }): JSX.Element {
  const [name, setName] = useState('');
  const close = useShellStore((s) => s.closeDialog);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => ref.current?.focus(), []);

  return (
    <Modal title="new group" testId="new-group-modal" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          controller.createGroup(name);
        }}
      >
        <label>
          name
          <GroupField
            value={name}
            onChange={setName}
            inputRef={ref}
            placeholder="pick or type a name"
          />
        </label>
        <div className="modal-actions">
          <button type="button" onClick={close}>
            cancel
          </button>
          <button type="submit" disabled={name.trim().length === 0}>
            create
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** C4 rule 3: removing the folder frees the sessions, it does not kill them -- and it says so. */
export function ConfirmRemoveGroupDialog({
  controller,
}: {
  controller: ShellController;
}): JSX.Element | null {
  const gid = useShellStore((s) => s.confirmRemoveGid);
  const group = controller.groups.find((g) => g.gid === gid);
  if (gid === null || group === undefined) return null;

  const count = controller.groupMembers(gid).length;
  const cancel = (): void => useShellStore.getState().setConfirmRemoveGroup(null);
  return (
    <Modal title="remove group" testId="confirm-remove-group" onClose={cancel}>
      <p>
        {`Remove ${group.name}? ${count} ${count === 1 ? 'session goes' : 'sessions go'} loose. Nothing is closed.`}
      </p>
      <div className="modal-actions">
        <button type="button" onClick={cancel}>
          cancel
        </button>
        <button type="button" onClick={() => controller.removeGroupConfirmed(gid)}>
          remove
        </button>
      </div>
    </Modal>
  );
}

export function ConfirmCloseDialog({ controller }: { controller: ShellController }): JSX.Element | null {
  const sid = useShellStore((s) => s.confirmCloseSid);
  const session = controller.sessions.find((s) => s.sid === sid);
  if (sid === null || session === undefined) return null;

  const cancel = (): void => useShellStore.getState().setConfirmClose(null);
  return (
    <Modal title="close session" testId="confirm-close" onClose={cancel}>
      <p>
        {session.name} is {session.state}. Close it?
      </p>
      <div className="modal-actions">
        <button type="button" onClick={cancel}>
          cancel
        </button>
        <button type="button" onClick={() => controller.closeConfirmed(sid)}>
          close
        </button>
      </div>
    </Modal>
  );
}
