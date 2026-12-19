/**
 * =====================================================================
 * Casilla de pedidos → Ventas ("Pedidos recibidos")
 * Va en la cuenta de Google pedidos.resortesnv@gmail.com.
 * =====================================================================
 *
 * QUÉ HACE
 * Cada 5 minutos mira la bandeja de entrada. Cada mail nuevo (con sus
 * adjuntos) se manda a la app de Ventas, que lo lee con la IA y lo deja en
 * "Pedidos recibidos" para controlar. Al hilo le pone la etiqueta:
 *   - "Procesado": entró bien.
 *   - "Error": falló; se reintenta solo en la próxima pasada.
 *   - "Error/Revisar a mano": falló 3 veces; ya no se reintenta.
 *     Para que vuelva a probar, sacale esa etiqueta (y la de Error).
 * Un mismo mail nunca entra dos veces (la app lo reconoce).
 *
 * CÓMO INSTALARLO (una sola vez)
 * 1. Entrá a https://script.google.com con la cuenta
 *    pedidos.resortesnv@gmail.com (no con la tuya).
 * 2. "Nuevo proyecto". Ponele de nombre "Pedidos a Ventas".
 * 3. Borrá lo que aparece en el editor y pegá TODO este archivo. Guardá
 *    (ícono del disquete).
 * 4. Engranaje "Configuración del proyecto" (a la izquierda) → abajo de
 *    todo, "Propiedades del script" → "Agregar propiedad del script".
 *    Cargá dos:
 *      VENTAS_URL     https://ventas.resortesnv.com.ar
 *      PEDIDOS_SECRET (el mismo valor que cargaste en Vercel como
 *                      PEDIDOS_MAIL_SECRET)
 *    Guardá. El secreto va SOLO ahí y en Vercel: nunca en este código.
 * 5. Volvé al editor ("<>" a la izquierda). Arriba, en la lista de
 *    funciones, elegí "probarConexion" y tocá "Ejecutar". La primera vez
 *    Google pide permisos: "Revisar permisos" → elegí la cuenta de
 *    pedidos → "Configuración avanzada" → "Ir a Pedidos a Ventas (no
 *    seguro)" → "Permitir". Abajo, en el registro, tiene que decir
 *    "Conexión OK".
 * 6. Elegí "instalar" y tocá "Ejecutar". Crea el activador que corre
 *    "revisarCasilla" cada 5 minutos (se ve en el reloj de la izquierda,
 *    "Activadores"). Listo.
 *
 * Para probar a mano sin esperar: elegí "revisarCasilla" y "Ejecutar".
 * El registro dice qué hizo con cada mail.
 */

var ETIQUETA_OK = 'Procesado';
var ETIQUETA_ERROR = 'Error';
var ETIQUETA_REVISAR = 'Error/Revisar a mano';
var MAX_INTENTOS = 3;
var HILOS_POR_PASADA = 20;
var MAX_ADJUNTO = 45 * 1024 * 1024; // límite práctico de Apps Script

// Avisos de Google y hilos ya resueltos no se miran.
var BUSQUEDA = 'in:inbox -label:' + ETIQUETA_OK + ' -label:' + ETIQUETA_REVISAR.replace(/[ \/]/g, '-') +
  ' -from:google.com -from:accounts.google.com -from:no-reply@accounts.google.com';

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'revisarCasilla') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisarCasilla').timeBased().everyMinutes(5).create();
  etiqueta_(ETIQUETA_OK);
  etiqueta_(ETIQUETA_ERROR);
  etiqueta_(ETIQUETA_REVISAR);
  Logger.log('Activador creado: revisarCasilla cada 5 minutos.');
}

function probarConexion() {
  var c = config_();
  var r = UrlFetchApp.fetch(c.url + '/api/pedidos-recibidos/mail/listo', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + c.secreto },
    payload: JSON.stringify({}),
    muteHttpExceptions: true,
  });
  // 400 "Falta el id" = la clave es correcta. 401 = la clave no coincide con Vercel.
  if (r.getResponseCode() === 400) Logger.log('Conexión OK');
  else if (r.getResponseCode() === 401 && r.getContentText().indexOf('No autorizado') < 0)
    Logger.log('Vercel pide su propio login (vista previa protegida): usá https://ventas.resortesnv.com.ar en VENTAS_URL.');
  else if (r.getResponseCode() === 401) Logger.log('La clave PEDIDOS_SECRET no coincide con PEDIDOS_MAIL_SECRET de Vercel.');
  else Logger.log('Respuesta inesperada ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
}

function revisarCasilla() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return; // otra pasada todavía está trabajando
  try {
    var c = config_();
    var props = PropertiesService.getScriptProperties();
    var miCuenta = Session.getEffectiveUser().getEmail().toLowerCase();
    var hilos = GmailApp.search(BUSQUEDA, 0, HILOS_POR_PASADA);
    hilos.forEach(function (hilo) {
      var clave = 'intentos_' + hilo.getId();
      var intentos = Number(props.getProperty(clave) || 0);
      try {
        hilo.getMessages().forEach(function (m) {
          if (m.isInTrash()) return;
          if (m.getFrom().toLowerCase().indexOf(miCuenta) >= 0) return; // lo mandó la casilla
          enviarMensaje_(c, m);
        });
        hilo.addLabel(etiqueta_(ETIQUETA_OK));
        hilo.removeLabel(etiqueta_(ETIQUETA_ERROR));
        props.deleteProperty(clave);
      } catch (e) {
        intentos++;
        props.setProperty(clave, String(intentos));
        hilo.addLabel(etiqueta_(ETIQUETA_ERROR));
        if (intentos >= MAX_INTENTOS) hilo.addLabel(etiqueta_(ETIQUETA_REVISAR));
        Logger.log('ERROR en "' + hilo.getFirstMessageSubject() + '" (intento ' + intentos + '): ' + e.message);
      }
    });
  } finally {
    lock.releaseLock();
  }
}

// Un mensaje: iniciar → subir adjuntos → listo. Si algo falla, tira error.
function enviarMensaje_(c, m) {
  var adjuntos = m.getAttachments({ includeInlineImages: true, includeAttachments: true });
  var lista = adjuntos.map(function (a) {
    return { nombre: a.getName() || 'adjunto', tipo: a.getContentType(), tamano: a.getSize() };
  });
  var cuerpo = m.getPlainBody() || '';
  var r = llamar_(c, '/api/pedidos-recibidos/mail/iniciar', {
    message_id: messageId_(m),
    de: emailDe_(m.getFrom()),
    de_nombre: nombreDe_(m.getFrom()),
    para: [m.getTo(), m.getCc()].filter(String).join(', '),
    asunto: m.getSubject(),
    fecha: m.getDate().toISOString(),
    cuerpo: cuerpo,
    adjuntos: lista,
  });
  if (r.subir) {
    r.adjuntos.forEach(function (a) {
      if (!a.url) return;
      var blob = adjuntos[a.indice];
      if (blob.getSize() > MAX_ADJUNTO) {
        Logger.log(r.codigo + ': ' + a.nombre + ' pesa demasiado para subirlo; queda en el mail.');
        return;
      }
      var s = UrlFetchApp.fetch(a.url, {
        method: 'put',
        contentType: blob.getContentType() || 'application/octet-stream',
        headers: { 'x-upsert': 'true' },
        payload: blob.getBytes(),
        muteHttpExceptions: true,
      });
      if (s.getResponseCode() >= 300) {
        throw new Error('No se pudo subir ' + a.nombre + ' (' + s.getResponseCode() + ')');
      }
    });
    var l = llamar_(c, '/api/pedidos-recibidos/mail/listo', { id: r.id });
    Logger.log(r.codigo + ' ← "' + m.getSubject() + '" (' + l.estado + ')');
  } else {
    Logger.log(r.codigo + ' ya estaba cargado: "' + m.getSubject() + '"');
  }
}

function llamar_(c, ruta, datos) {
  var r = UrlFetchApp.fetch(c.url + ruta, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + c.secreto },
    payload: JSON.stringify(datos),
    muteHttpExceptions: true,
  });
  var codigo = r.getResponseCode();
  var texto = r.getContentText();
  if (codigo >= 300) throw new Error(ruta + ' respondió ' + codigo + ': ' + texto.slice(0, 300));
  return JSON.parse(texto);
}

function config_() {
  var p = PropertiesService.getScriptProperties();
  var url = (p.getProperty('VENTAS_URL') || '').replace(/\/+$/, '');
  var secreto = p.getProperty('PEDIDOS_SECRET') || '';
  if (!url || !secreto) throw new Error('Faltan VENTAS_URL o PEDIDOS_SECRET en las Propiedades del script.');
  return { url: url, secreto: secreto };
}

// Message-ID del mail (igual en todas las copias); si no trae, el id de Gmail.
function messageId_(m) {
  var id = '';
  try {
    id = m.getHeader('Message-ID') || '';
  } catch (e) {}
  return id.trim() || 'gmail:' + m.getId();
}

function emailDe_(desde) {
  var m = /<([^>]+)>/.exec(desde);
  return (m ? m[1] : desde).trim().toLowerCase();
}

function nombreDe_(desde) {
  var m = /^\s*"?([^"<]*)"?\s*</.exec(desde);
  return m ? m[1].trim() : '';
}

function etiqueta_(nombre) {
  return GmailApp.getUserLabelByName(nombre) || GmailApp.createLabel(nombre);
}
