/** Tipos de "Pedidos recibidos" (lo que devuelve ventas.pedido_recibido_detalle). */

/** Bucket privado de Storage con los archivos de cada pedido. */
export const BUCKET_PEDIDOS = "pedidos-recibidos";

export type EstadoPedido =
  | "leyendo"
  | "error_lectura"
  | "para_controlar"
  | "controlado"
  | "csv_generado"
  | "ingresado"
  | "descartado";

export const ESTADOS_PEDIDO: Record<EstadoPedido, string> = {
  leyendo: "Leyendo…",
  error_lectura: "Error de lectura",
  para_controlar: "Para controlar",
  controlado: "Controlado",
  csv_generado: "CSV generado",
  ingresado: "Ingresado",
  descartado: "Descartado",
};

export type Semaforo = "verde" | "amarillo" | "rojo";
export type Reparto = "NV" | "PRUEBA" | "50/50";

export type Motivo = {
  nivel: "rojo" | "amarillo" | "info" | "aceptado";
  codigo: string;
  texto: string;
};

export type Pistas = {
  razon_social?: string[];
  emails?: string[];
  telefonos?: string[];
  contactos?: string[];
  cuit?: string[];
};

export type PedidoRecibido = {
  id_pedido: string;
  id_empresa: string;
  numero: number;
  codigo: string;
  estado: EstadoPedido;
  origen: "pagina" | "mail";
  texto_pegado: string | null;
  tipo_detectado: "pedido" | "consulta" | "postventa" | "otro" | null;
  notas_ia: string | null;
  error_lectura: string | null;
  lectura_iniciada_en: string | null;
  lecturas: number;
  tiene_resultado_ia: boolean;
  cliente_pistas: Pistas;
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string | null;
  cliente_confirmado_nombre: string | null;
  cliente_confirmado_en: string | null;
  oc_numero: string | null;
  oc_duplicada: { texto: string; origen: string } | null;
  oc_duplicada_confirmada: boolean;
  fecha_pedido: string | null;
  fecha_entrega: string | null;
  fecha_entrega_origen: "pedido" | "urgente" | "plazo" | "manual" | null;
  urgente: boolean;
  transporte: string | null;
  reparto: Reparto;
  descuento_pct: number;
  observacion: string | null;
  semaforo: Semaforo | null;
  motivos: Motivo[];
  aceptados: string[];
  cargado_nombre: string;
  cargado_en: string;
  controlado_nombre: string | null;
  controlado_en: string | null;
  csv_nombre: string | null;
  csv_generado_en: string | null;
  csv_veces: number;
  pedido_base: string | null;
  pedido_nro: string | null;
  ingresado_en: string | null;
  motivo_descarte: string | null;
  descartado_nombre: string | null;
  descartado_en: string | null;
  actualizado_en: string;
};

export type ProductoRenglon = {
  id_producto: string;
  codigo_nv: string;
  descripcion: string | null;
  largo: number | null;
  carrera: number | null;
  carter: number | null;
  fuerza_n: number | null;
  terminal_carter: string | null;
  terminal_carter_desc: string | null;
  terminal_vastago: string | null;
  terminal_vastago_desc: string | null;
  id_terminal_carter: string | null;
  id_terminal_vastago: string | null;
};

export type Sugerencia = { id_producto: string; codigo: string; motivo: string };

export type RenglonPedido = {
  id_renglon: string;
  orden: number;
  texto_original: string | null;
  codigo_escrito: string | null;
  codigo_cliente: string | null;
  oem: string | null;
  descripcion: string | null;
  confianza: "alta" | "media" | "baja" | null;
  id_producto: string | null;
  articulo_dragon: string | null;
  articulo_descripcion: string | null;
  codigo_origen: string | null;
  codigo_no_encontrado: string | null;
  prefijo_sugerido: string | null;
  historial_compras: number | null;
  sugerencias: Sugerencia[];
  cantidad: number;
  cantidad_nv: number;
  cantidad_prueba: number;
  precio: number | null;
  fuerza_pedida: number | null;
  largo_pedido: number | null;
  carrera_pedida: number | null;
  tubo_pedido: number | null;
  terminales_texto: string | null;
  cambio_pedido: string | null;
  fuerza_n: number | null;
  id_insumo_terminal_carter: string | null;
  id_insumo_terminal_vastago: string | null;
  observacion: string | null;
  observacion_auto: string | null;
  medidas_confirmadas: boolean;
  semaforo: Semaforo | null;
  motivos: Motivo[];
  aceptados: string[];
  producto: ProductoRenglon | null;
};

export type ArchivoPedido = {
  id_archivo: string;
  storage_path: string;
  nombre: string;
  tipo: "chat" | "texto" | "pdf" | "imagen" | "planilla" | "zip" | "otro";
  mime: string | null;
  tamano: number | null;
  de_zip: boolean;
  orden: number;
};

export type HistorialPedido = { fecha: string; accion: string; detalle: unknown; usuario: string };

export type DetallePedido = {
  pedido: PedidoRecibido;
  cliente: {
    id_cliente: string;
    codigo: string | null;
    razon_social: string;
    cuit: string | null;
    descuento_pct: number | null;
    lista_precio: string | null;
    reparto_config: Reparto | null;
  } | null;
  archivos: ArchivoPedido[];
  renglones: RenglonPedido[];
  config: { dragon_obs_max: number | null; plazo_entrega_dias: number | null } | null;
  historial: HistorialPedido[];
};

export type ClienteSugerido = {
  id_cliente: string;
  codigo: string;
  razon_social: string;
  motivo: string;
  puntaje: number;
};

export type InsumoTerminal = {
  id_insumo: string;
  categoria: "terminal_carter" | "terminal_vastago";
  codigo: string;
  descripcion: string;
  terminal: string | null;
};

/** Código que se muestra / va al Dragon en un renglón. */
export function codigoRenglon(r: Pick<RenglonPedido, "producto" | "articulo_dragon">): string | null {
  return r.producto?.codigo_nv ?? r.articulo_dragon ?? null;
}
