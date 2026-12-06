import { useState } from "react";
import { fetchProfiles } from "../api";
import { CreateUserModal } from "../components/CreateUserModal";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { shortDate } from "../format";
import { useApi } from "../useApi";

export function Users() {
  const [reloadKey, setReloadKey] = useState(0);
  const { data, loading, error } = useApi(fetchProfiles, [reloadKey]);
  const [creating, setCreating] = useState(false);
  const profiles = data ?? [];
  const admins = profiles.filter((profile) => profile.role === "admin").length;
  const demo = profiles.filter((profile) => profile.is_demo === 1).length;

  return (
    <Panel
      title="Usuarios"
      subtitle={
        profiles.length + " perfiles · " + admins + " admin · " + demo + " demo"
      }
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
                  <th>Rol</th>
                  <th>Origen</th>
                  <th>Teléfono</th>
                  <th>Alta</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => (
                  <tr key={profile.id}>
                    <td className="table__primary">@{profile.username}</td>
                    <td>{profile.full_name}</td>
                    <td>
                      <span className={"chip " + (profile.role === "admin" ? "chip--accent" : "")}>
                        {profile.role}
                      </span>
                    </td>
                    <td>
                      {profile.is_demo === 1 ? (
                        <span className="chip chip--muted">demo</span>
                      ) : (
                        <span className="chip chip--ok">real</span>
                      )}
                    </td>
                    <td className="table__nowrap">{profile.phone}</td>
                    <td className="table__nowrap">{shortDate(profile.created_at.slice(0, 10))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      <p className="panel__note">
        Esta vista local muestra PII (nombre y teléfono) porque corre en 127.0.0.1 y no se
        publica. &quot;Crear usuario&quot; da de alta una cuenta real (rol user) sin enviar correo:
        el correo queda verificado y la cuenta puede iniciar sesión de inmediato.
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
    </Panel>
  );
}
