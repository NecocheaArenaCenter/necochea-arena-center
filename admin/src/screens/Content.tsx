import { Panel } from "../components/Panel";

export function Content() {
  return (
    <Panel title="Contenido" subtitle="CMS del sitio público">
      <div className="placeholder">
        <span className="chip chip--accent">Próximamente</span>
        <h3 className="placeholder__title">La gestión de contenido llega en F2+</h3>
        <p className="placeholder__text">
          Este shell de administración es de solo lectura sobre la base local. La edición
          de textos, juegos, precios y el publicador de contenido se planifican para la etapa
          siguiente del programa de administración.
        </p>
        <ul className="placeholder__list">
          <li>Catálogo y precios editables con historial.</li>
          <li>Textos de la landing y páginas legales.</li>
          <li>Tema del sitio (colores y tipografía) con borrador y publicación.</li>
          <li>Imágenes y almacenamiento cuando exista proveedor.</li>
        </ul>
      </div>
    </Panel>
  );
}