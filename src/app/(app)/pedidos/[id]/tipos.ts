/** Lo que devuelve ventas.pedido_recibido(id). */

export type Motivo = {
  nivel: "rojo" | "amarillo" | "info";
  texto: string;
  clave?: string;
  codigos?: { id_producto: string; codigo_nv: string; descripcion: string; largo: number; carrera: number; carter: number; fuerza_n: number }[];
};

export type SugerenciaCliente = { id_cliente: string; codigo: string; razon_social: string; puntaje: number; motivo: string };

export type RenglonRecibido = {
  id_renglon: string;
  orden: number;
  texto_original: string | null;
  codigo_escrito: string | null;
  codigo_cliente: string | null;
  oem: string | null;
  descripcion: string | null;
  fuerza_pedida_n: number | null;
  largo_mm: number | null;
  carrera_mm: number | null;
  tubo_mm: number | null;
  terminales_texto: string | null;
  cambio_pedido: string | null;
  confianza: "alta" | "media" | "baja" | null;
  id_producto: string | null;
  codigo_nv: string | null;
  articulo_dragon: string | null;
  origen_codigo: string | null;
  sugerencias: { tipo: string; prefijo?: string }[];
  cantidad: number | null;
  precio: number | null;
  /** Precio de lista que puso la base (mientras precio = precio_lista, viene de la lista). */
  precio_lista: number | null;
  precio_lista_nombre: string | null;
  fuerza_n: number | null;
  id_insumo_carter: string | null;
  id_insumo_vastago: string | null;
  medidas_decision: "cambio" | "catalogo" | null;
  observacion: string | null;
  observacion_auto: string | null;
  cantidad_nv: number | null;
  cantidad_prueba: number | null;
  reparto_manual: boolean;
  semaforo: "verde" | "amarillo" | "rojo" | null;
  motivos: Motivo[];
  aceptado_en: string | null;
  producto: {
    codigo_nv: string;
    descripcion: string;
    largo: number | null;
    carrera: number | null;
    carter: number | null;
    fuerza_n: number | null;
    terminal_carter: string | null;
    terminal_carter_desc: string | null;
    terminal_vastago: string | null;
    terminal_vastago_desc: string | null;
  } | null;
  insumo_carter: string | null;
  insumo_carter_desc: string | null;
  insumo_vastago: string | null;
  insumo_vastago_desc: string | null;
};

export type PedidoRecibido = {
  id_pedido_recibido: string;
  codigo: string;
  estado: string;
  origen: string;
  tipo_detectado: string | null;
  tipo_confirmado: boolean;
  notas_ia: string[];
  error_lectura: string | null;
  lectura_modelo: string | null;
  cliente_pistas: {
    razon_social?: string | null;
    emails?: string[];
    telefonos?: string[];
    contacto?: string | null;
    contacto_whatsapp?: string | null;
    cuit?: string | null;
  };
  cliente_sugerencias: SugerenciaCliente[];
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_razon_social: string | null;
  cliente_confirmado_por: string | null;
  oc_numero: string | null;
  oc_duplicada: { donde: string; texto: string }[];
  oc_duplicada_confirmada: boolean;
  fecha_pedido: string | null;
  fecha_entrega: string | null;
  fecha_entrega_origen: string | null;
  urgente: boolean;
  transporte: string | null;
  reparto: "NV" | "PRUEBA" | "50/50";
  descuento_pct: number;
  observacion: string | null;
  semaforo: "verde" | "amarillo" | "rojo" | null;
  motivos: Motivo[];
  cargado_por_nombre: string;
  cargado_en: string;
  actualizado_en: string;
  mail_asunto: string | null;
  mail_de: string | null;
  controlado_por_nombre: string | null;
  controlado_en: string | null;
  csv_generado_en: string | null;
  pedido_dragon_base: string | null;
  pedido_dragon_nro: string | null;
  motivo_descarte: string | null;
  descartado_en: string | null;
  cliente_reparto: string | null;
  cliente_descuento: number | null;
  obs_max: number | null;
  renglones: RenglonRecibido[];
};

export type InsumoTerminal = { id_insumo: string; categoria: "terminal_carter" | "terminal_vastago"; codigo: string; descripcion: string; terminal: string | null };
