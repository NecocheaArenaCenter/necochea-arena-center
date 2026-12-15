import { useState } from "react";
import { ApiError, deleteUser } from "../api";
import type { Profile } from "../types";
import { Modal } from "./Modal";

export function DeleteUserModal({
  profile,
  onClose,
  onDeleted,
}: {
  profile: Profile;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setError(null);
    setSubmitting(true);
    try {
      await deleteUser(profile.id);
      onDeleted();
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Borrar usuario"
      subtitle={"@" + profile.username}
      onClose={submitting ? () => undefined : onClose}
      footer={
        <div className="modal__actions">
          <button type="button" className="button" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="button"
            className="button button--danger"
            onClick={confirm}
            disabled={submitting}
          >
            {submitting ? "Borrando..." : "Borrar usuario"}
          </button>
        </div>
      }
    >
      <div className="callout callout--warn">
        Se eliminarán la cuenta, sesiones, tokens y favoritos. No se puede deshacer.
      </div>
      <p className="form-hint">
        Usuario: <strong>@{profile.username}</strong>
      </p>
      {error ? <div className="callout callout--error">{error}</div> : null}
    </Modal>
  );
}
