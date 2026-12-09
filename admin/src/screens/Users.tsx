import { useState } from "react";
import { fetchProfiles } from "../api";
import { CreateUserModal } from "../components/CreateUserModal";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { ResetPasswordModal } from "../components/ResetPasswordModal";
import { RecoveryLinkModal } from "../components/RecoveryLinkModal";
import { shortDate } from "../format";
import type { Profile } from "../types";
import { useApi } from "../useApi";

export function Users() {
  const [reloadKey, setReloadKey] = useState(0);
  const { data, loading, error } = useApi(fetchProfiles, [reloadKey]);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<Profile | null>(null);
  const [recovering, setRecovering] = useState<Profile | null>(null);
  const profiles = data ?? [];
  const admins = profiles.filter((profile) => profile.role === "admin").length;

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
                  <th>Favoritos</th>
                  <th>Alta</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => (
                  <tr key={profile.id}>
                    <td>
                      <div className="user-cell">
                        <span className="table__primary">@{profile.username}</span>
                        {profile.role === "admin" ? (
                          <span className="chip chip--accent">Admin</span>
                        ) : null}
                        {profile.is_demo === 1 ? (
                          <span className="chip chip--muted">demo</span>
                        ) : null}
                      </div>
                    </td>
                    <td>{profile.full_name}</td>
                    <td className="table__nowrap">{profile.email ?? "—"}</td>
                    <td className="table__nowrap">{profile.phone_display}</td>
                    <td>
                      <div className="password-cell">
                        <span className="password-mask">••••••••</span>
                        <button
                          type="button"
                          className="button button--ghost button--sm"
                          onClick={() => setResetting(profile)}
                        >
                          Resetear contraseña
                        </button>
                        <button
                          type="button"
                          className="button button--ghost button--sm"
                          onClick={() => setRecovering(profile)}
                        >
                          Enviar recuperación
                        </button>
                        {profile.must_change_password === 1 ? (
                          <span className="chip chip--warn">cambio pendiente</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="favorites-cell">
                      {(profile.favorites ?? []).length > 0 ? (profile.favorites ?? []).join(", ") : "—"}
                    </td>
                    <td className="table__nowrap">{shortDate(profile.created_at.slice(0, 10))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      <p className="panel__note">
        Esta vista local muestra PII (nombre, correo, teléfono y juegos favoritos) porque corre en
        127.0.0.1 y no se publica. Las contraseñas se guardan solo como hash: no se pueden ver, solo
        resetear; la contraseña temporal se muestra una única vez.
      </p>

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
    </Panel>
  );
}
