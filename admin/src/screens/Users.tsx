import { useState } from "react";
import { fetchProfiles } from "../api";
import { CreateUserModal } from "../components/CreateUserModal";
import { DeleteUserModal } from "../components/DeleteUserModal";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { ResetPasswordModal } from "../components/ResetPasswordModal";
import { RecoveryLinkModal } from "../components/RecoveryLinkModal";
import { UserDetailModal } from "../components/UserDetailModal";
import { shortDate } from "../format";
import type { Profile } from "../types";
import { useApi } from "../useApi";
import { useDataVersion } from "../useDataVersion";

function deleteBlockedReason(profile: Profile): string | null {
  if (profile.role === "admin") return "No se puede borrar una cuenta de administrador.";
  if (profile.is_demo === 1) return "No se puede borrar un perfil demo.";
  return null;
}

export function Users() {
  const [reloadKey, setReloadKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<Profile | null>(null);
  const [resetting, setResetting] = useState<Profile | null>(null);
  const [recovering, setRecovering] = useState<Profile | null>(null);
  const [deleting, setDeleting] = useState<Profile | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const paused =
    creating || detail !== null || resetting !== null || recovering !== null || deleting !== null;
  const dataTick = useDataVersion(paused);
  const { data, loading, error } = useApi(fetchProfiles, [reloadKey, dataTick]);
  const profiles = data ?? [];
  const admins = profiles.filter((profile) => profile.role === "admin").length;

  function openReset(profile: Profile) {
    setDetail(null);
    setResetting(profile);
  }

  function openRecover(profile: Profile) {
    setDetail(null);
    setRecovering(profile);
  }

  function openDelete(profile: Profile) {
    setNotice(null);
    setDeleting(profile);
  }

  return (
    <Panel
      title="Usuarios"
      subtitle={profiles.length + " perfiles · " + admins + " admin"}
      actions={
        <button
          type="button"
          className="button button--primary button--sm"
          onClick={() => setCreating(true)}
        >
          <span className="button__plus">+</span> Crear usuario
        </button>
      }
    >
      <FetchState loading={loading} error={error} />
      {notice ? (
        <div className="callout callout--success" role="status">
          {notice}
        </div>
      ) : null}
      {!loading && !error ? (
        profiles.length === 0 ? (
          <EmptyState title="No hay perfiles" hint="Ejecuta db:setup para cargar las fixtures." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Nombre</th>
                  <th>Correo</th>
                  <th>Teléfono</th>
                  <th>Contraseña</th>
                  <th>Alta</th>
                  <th aria-label="Detalle" />
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => {
                  const blockedReason = deleteBlockedReason(profile);
                  return (
                    <tr key={profile.id}>
                      <td>
                        <div className="user-cell">
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => setDetail(profile)}
                          >
                            @{profile.username}
                          </button>
                          {profile.role === "admin" ? (
                            <span className="chip chip--accent">Admin</span>
                          ) : null}
                          {profile.is_demo === 1 ? (
                            <span className="chip chip--muted">demo</span>
                          ) : null}
                        </div>
                      </td>
                      <td>{profile.full_name}</td>
                      <td className="table__nowrap">{profile.email ?? "-"}</td>
                      <td className="table__nowrap">{profile.phone_display}</td>
                      <td>
                        <div className="password-cell">
                          {profile.is_demo === 1 || profile.email === null ? (
                            <span className="detail-muted">Sin contraseña</span>
                          ) : (
                            <span className="password-mask">
                              {"\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022"}
                            </span>
                          )}
                          {profile.must_change_password === 1 ? (
                            <span className="chip chip--warn">cambio pendiente</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="table__nowrap">{shortDate(profile.created_at.slice(0, 10))}</td>
                      <td className="table__nowrap">
                        <div className="user-actions">
                          <button
                            type="button"
                            className="button button--ghost button--sm"
                            onClick={() => setDetail(profile)}
                          >
                            Ver detalle
                          </button>
                          <button
                            type="button"
                            className="button button--sm button--danger"
                            disabled={blockedReason !== null}
                            title={blockedReason ?? "Borrar usuario"}
                            onClick={() => openDelete(profile)}
                          >
                            Borrar usuario
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      <p className="panel__note">
        Esta vista local muestra PII (nombre, correo, teléfono y juegos) porque corre en
        127.0.0.1 y no se publica. El detalle separa Datos y Juegos; las contraseñas se guardan
        solo como hash, por eso solo se muestra un valor enmascarado y las acciones de reset o
        recuperación. La contraseña temporal se muestra una única vez.
      </p>

      {detail ? (
        <UserDetailModal
          profile={detail}
          onClose={() => setDetail(null)}
          onReset={openReset}
          onRecover={openRecover}
          onPhoneUpdated={(result) => {
            setDetail((current) =>
              current && current.id === result.id
                ? {
                    ...current,
                    phone: result.phone,
                    phone_display: result.phone_display,
                    phone_verified_at: result.phone_verified_at,
                  }
                : current
            );
            setReloadKey((value) => value + 1);
          }}
          onIdentityUpdated={(result) => {
            setDetail((current) =>
              current && current.id === result.id
                ? {
                    ...current,
                    username: result.username,
                    full_name: result.full_name,
                  }
                : current
            );
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {creating ? (
        <CreateUserModal
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {recovering ? (
        <RecoveryLinkModal profile={recovering} onClose={() => setRecovering(null)} />
      ) : null}

      {resetting ? (
        <ResetPasswordModal
          profile={resetting}
          onClose={() => setResetting(null)}
          onDone={() => {
            setResetting(null);
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {deleting ? (
        <DeleteUserModal
          profile={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            setDetail(null);
            setNotice("Usuario borrado");
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}
    </Panel>
  );
}
