// backend/src/socket.js
const { Server } = require("socket.io");

let io = null;
// Estado en memoria del turno del lector de código de barras compartido por sucursal
// { [sucursalId]: { caja_activa: 1|2|null, holder_nombre: string, socket_id: string|null, updated_at: string } }
const scannerTurnBySucursal = new Map();

const getScannerState = (sucursalId) => {
  const key = String(sucursalId || 1);
  return (
    scannerTurnBySucursal.get(key) || {
      sucursal_id: Number(sucursalId) || 1,
      caja_activa: null,
      holder_nombre: "",
      socket_id: null,
      updated_at: new Date().toISOString(),
    }
  );
};

/**
 * Inicializa el servidor de Socket.io sobre el servidor HTTP existente de Express.
 * Configura CORS permisivo para desarrollo y salas dinámicas para sucursales,
 * cortadores y clientes individuales.
 */
const initSocket = (httpServer) => {
  const defaultAllowedOrigins = [
    "https://abastecedoravalette.digital",
    "https://www.abastecedoravalette.digital",
    "https://admin.abastecedoravalette.digital",
    "https://api.abastecedoravalette.digital",
    "https://abastecedora-calette.vercel.app",
    "https://abastecedora-valette.vercel.app",
  ];
  const envAllowed = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
    : [];
  const allowedOrigins = Array.from(new Set([...defaultAllowedOrigins, ...envAllowed]));

  const isOriginAllowed = (origin) => {
    if (!origin) return true;
    const cleanOrigin = origin.replace(/\/$/, "");
    if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(cleanOrigin)) return true;
    if (/^https:\/\/(.*\.)?abastecedoravalette\.digital$/.test(cleanOrigin)) return true;
    if (/^https:\/\/abastecedora-(calette|valette)(.*)?\.vercel\.app$/.test(cleanOrigin)) return true;
    if (allowedOrigins.includes("*") || allowedOrigins.includes(cleanOrigin) || allowedOrigins.includes(origin)) return true;
    return false;
  };

  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          return callback(null, true);
        }
        console.warn(`[Socket CORS] Origen bloqueado: ${origin}`);
        callback(new Error(`Socket CORS bloqueado: ${origin}`));
      },
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      credentials: true,
    },
    pingTimeout: 60000,
    pingInterval: 25000,
  });

  const extractRoomId = (payload, key) => {
    if (payload && typeof payload === "object") {
      return payload[key] || payload.id || null;
    }
    return payload || null;
  };

  io.on("connection", (socket) => {
    console.log(`⚡ [Socket.io] Nuevo cliente conectado: ${socket.id}`);

    // 1. Unirse a la sala de una sucursal específica (para cajeras y administradores)
    socket.on("join_sucursal", (payload) => {
      const sucursalId = extractRoomId(payload, "sucursal_id");
      if (!sucursalId) return;
      const room = `sala_sucursal_${sucursalId}`;
      socket.join(room);
      console.log(`👥 Socket ${socket.id} se unió a ${room}`);
    });

    socket.on("leave_sucursal", (payload) => {
      const sucursalId = extractRoomId(payload, "sucursal_id");
      if (!sucursalId) return;
      const room = `sala_sucursal_${sucursalId}`;
      socket.leave(room);
      console.log(`🚪 Socket ${socket.id} abandonó ${room}`);
    });

    // 2. Unirse a la sala de cortadores/fraccionadores de una sucursal
    socket.on("join_cortadores", (payload) => {
      const sucursalId = extractRoomId(payload, "sucursal_id");
      if (!sucursalId) return;
      const room = `sala_cortadores_${sucursalId}`;
      socket.join(room);
      console.log(`🥩 Socket ${socket.id} (Cortador) se unió a ${room}`);
    });

    // 3. Unirse a la sala privada de un cliente (para seguimiento de sus pedidos)
    socket.on("join_cliente", (payload) => {
      const clienteId = extractRoomId(payload, "cliente_id");
      if (!clienteId) return;
      const room = `sala_cliente_${clienteId}`;
      socket.join(room);
      console.log(`👤 Socket ${socket.id} se unió a sala privada ${room}`);
    });

    // 3b. Unirse a la sala de seguimiento de un pedido específico
    socket.on("join_pedido", (payload) => {
      const pedidoId = extractRoomId(payload, "pedido_id");
      if (!pedidoId) return;
      const room = `sala_pedido_${pedidoId}`;
      socket.join(room);
      console.log(`🧾 Socket ${socket.id} se unió a ${room}`);
    });

    // 4. Unirse a la sala global de stock / catálogo
    socket.on("join_stock", () => {
      socket.join("sala_stock");
      console.log(`📦 Socket ${socket.id} se unió a sala_stock`);
    });

    // 5. Canal POS Mostrador: Turno del lector de código de barras compartido (Caja 1 / Caja 2)
    socket.on("pos_scanner_status", (payload) => {
      const sucursalId = extractRoomId(payload, "sucursal_id") || 1;
      socket.emit("pos_scanner_state", getScannerState(sucursalId));
    });

    socket.on("pos_scanner_claim", (payload) => {
      const sucursalId = Number(payload?.sucursal_id) || 1;
      const numeroCaja = Number(payload?.numero_caja) || 1;
      const holderNombre = String(payload?.holder_nombre || `Caja ${numeroCaja}`).slice(0, 80);
      const nextState = {
        sucursal_id: sucursalId,
        caja_activa: numeroCaja,
        holder_nombre: holderNombre,
        socket_id: socket.id,
        updated_at: new Date().toISOString(),
      };
      scannerTurnBySucursal.set(String(sucursalId), nextState);
      io.to(`sala_sucursal_${sucursalId}`).emit("pos_scanner_state", nextState);
    });

    socket.on("pos_scanner_release", (payload) => {
      const sucursalId = Number(payload?.sucursal_id) || 1;
      const current = getScannerState(sucursalId);
      if (
        !payload?.numero_caja ||
        Number(current.caja_activa) === Number(payload.numero_caja) ||
        current.socket_id === socket.id
      ) {
        const nextState = {
          sucursal_id: sucursalId,
          caja_activa: null,
          holder_nombre: "",
          socket_id: null,
          updated_at: new Date().toISOString(),
        };
        scannerTurnBySucursal.set(String(sucursalId), nextState);
        io.to(`sala_sucursal_${sucursalId}`).emit("pos_scanner_state", nextState);
      }
    });

    socket.on("pos_barcode_broadcast", (payload) => {
      const sucursalId = Number(payload?.sucursal_id) || 1;
      const barcode = String(payload?.barcode || "").trim().slice(0, 64);
      if (!barcode) return;
      const state = getScannerState(sucursalId);
      const targetCaja = Number(payload?.target_caja) || state.caja_activa || 1;
      io.to(`sala_sucursal_${sucursalId}`).emit("pos_barcode_scan", {
        sucursal_id: sucursalId,
        barcode,
        target_caja: targetCaja,
        from_socket: socket.id,
        timestamp: new Date().toISOString(),
      });
    });

    socket.on("disconnect", (reason) => {
      // Liberar automáticamente el lector si la terminal que tenía el turno se desconecta
      for (const [sucKey, st] of scannerTurnBySucursal.entries()) {
        if (st.socket_id === socket.id) {
          const released = {
            sucursal_id: Number(sucKey) || 1,
            caja_activa: null,
            holder_nombre: "",
            socket_id: null,
            updated_at: new Date().toISOString(),
          };
          scannerTurnBySucursal.set(sucKey, released);
          io.to(`sala_sucursal_${sucKey}`).emit("pos_scanner_state", released);
        }
      }
      console.log(`🔌 [Socket.io] Desconectado ${socket.id}: ${reason}`);
    });
  });

  return io;
};

/**
 * Retorna la instancia activa de Socket.io
 */
const getIO = () => {
  if (!io) {
    console.warn("⚠ [Socket.io] getIO() llamado antes de initSocket()");
  }
  return io;
};

/**
 * Emite evento de nuevo pedido a la sucursal y alerta comanda a los cortadores
 */
const emitirNuevoPedido = (sucursalId, pedido) => {
  if (!io) return;
  const roomSucursal = `sala_sucursal_${sucursalId}`;
  const roomCortadores = `sala_cortadores_${sucursalId}`;

  console.log(`📢 Emitiendo 'nuevo_pedido' a ${roomSucursal} y ${roomCortadores}`);
  io.to(roomSucursal).emit("nuevo_pedido", pedido);
  io.to(roomCortadores).emit("alerta_cortador", {
    mensaje: `¡Nuevo pedido #${pedido.id} para fraccionar!`,
    pedidoId: pedido.id,
    pedido,
    timestamp: new Date().toISOString(),
  });
};

/**
 * Emite evento de actualización de estado de un pedido al cliente y al panel admin
 */
const emitirActualizacionPedido = (clienteId, sucursalId, pedido) => {
  if (!io) return;

  const pedidoPublico = pedido
    ? {
        ...pedido,
        direccion_entrega: null,
        cliente_telefono: null,
        cliente_email: null,
      }
    : pedido;

  if (clienteId) {
    const roomCliente = `sala_cliente_${clienteId}`;
    console.log(`📢 Emitiendo 'pedido_actualizado' a ${roomCliente}`);
    io.to(roomCliente).emit("pedido_actualizado", pedidoPublico);
  }

  if (pedido && pedido.id) {
    const roomPedido = `sala_pedido_${pedido.id}`;
    io.to(roomPedido).emit("pedido_actualizado", pedidoPublico);
  }

  if (sucursalId) {
    const roomSucursal = `sala_sucursal_${sucursalId}`;
    io.to(roomSucursal).emit("pedido_actualizado", pedido);
  }
};

/**
 * Emite evento de cambio de stock a la sucursal y a la sala general
 */
const emitirCambioStock = (sucursalId, data) => {
  if (!io) return;
  if (sucursalId) {
    io.to(`sala_sucursal_${sucursalId}`).emit("stock_actualizado", data);
  }
  io.to("sala_stock").emit("stock_actualizado", data);
};

/**
 * Emite evento de cambio en catálogo (creación, edición, eliminación o promos)
 */
const emitirCambioCatalogo = (data) => {
  if (!io) return;
  console.log("📢 [Socket.io] Emitiendo 'catalogo_actualizado'");
  io.emit("catalogo_actualizado", data);
};

/**
 * Emite evento de cambio en contenido dinámico del sitio (Home / Inicio)
 */
const emitirCambioContenido = (data) => {
  if (!io) return;
  console.log("📢 [Socket.io] Emitiendo 'contenido_actualizado'");
  io.emit("contenido_actualizado", data);
};

/**
 * Emite evento de notificación genérica o personalizada
 */
const emitirNotificacion = (notificacion) => {
  if (!io) return;

  if (notificacion.cliente_id) {
    const roomCliente = `sala_cliente_${notificacion.cliente_id}`;
    console.log(`📢 Emitiendo 'nueva_notificacion' a ${roomCliente}`);
    io.to(roomCliente).emit("nueva_notificacion", notificacion);
  }
  if (notificacion.pedido_id) {
    const roomPedido = `sala_pedido_${notificacion.pedido_id}`;
    io.to(roomPedido).emit("nueva_notificacion", notificacion);
  }
  if (!notificacion.cliente_id && !notificacion.pedido_id) {
    if (notificacion.sucursal_id) {
      const roomSucursal = `sala_sucursal_${notificacion.sucursal_id}`;
      console.log(`📢 Emitiendo 'nueva_notificacion' a ${roomSucursal}`);
      io.to(roomSucursal).emit("nueva_notificacion", notificacion);
    } else {
      console.log("📢 Emitiendo 'nueva_notificacion' global (broadcast)");
      io.emit("nueva_notificacion", notificacion);
    }
  }
};

const emitirEventoPOS = (sucursalId, eventName, data) => {
  if (!io) return;
  io.to(`sala_sucursal_${sucursalId || 1}`).emit(eventName, data);
};

module.exports = {
  initSocket,
  getIO,
  emitirNuevoPedido,
  emitirActualizacionPedido,
  emitirCambioStock,
  emitirCambioCatalogo,
  emitirCambioContenido,
  emitirNotificacion,
  emitirEventoPOS,
};
