export function FetchState({ loading, error }: { loading: boolean; error: string | null }) {
  if (loading) {
    return (
      <div className="fetch-state">
        <span className="spinner" aria-hidden="true" />
        Cargando datos...
      </div>
    );
  }
  if (error) {
    return (
      <div className="fetch-state fetch-state--error">
        <p className="fetch-state__title">No se pudieron leer los datos</p>
        <p className="fetch-state__detail">{error}</p>
        <p className="fetch-state__hint">
          Verifica que la API local este corriendo en 127.0.0.1:3001 y que exista `data/nac.db`.
        </p>
      </div>
    );
  }
  return null;
}