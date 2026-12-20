// backend/src/controllers/empleados.controller.js
const crypto = require("crypto");
const pool = require("../db");

/**
 * GET /sucursales/:id/empleados
 * Obtiene el equipo de una sucursal con el conteo de pedidos fraccionados hoy
 */
const getEmpleadosBySucursal = async (req, res) => {
  const { id } = req.params;

  try {
    const sucRes = await pool.query(
      `SELECT id FROM sucursales WHERE id::text = $1 OR slug = $1 LIMIT 1`,
      [id]
    );

    if (sucRes.rows.length === 0) {
      return res.status(404).json({ error: "Sucursal no encontrada" });
    }

    const sucursalId = sucRes.rows[0].id;

    const result = await pool.query(
      `SELECT 
         e.id, e.nombre, e.apodo, e.rol, e.email, e.sucursal_id, e.telefono, e.activo, e.creado_en,
         COALESCE(e.sueldo_base, 0)::numeric AS sueldo_base,
         COALESCE(e.frecuencia_pago, 'mensual') AS frecuencia_pago,
         COALESCE(e.dia_cierre_habitual, 1)::int AS dia_cierre_habitual,
         COALESCE(
           (
             SELECT COUNT(p.id) 
             FROM pedidos p 
             WHERE p.cortador_id = e.id AND p.creado_en >= CURRENT_DATE AND p.estado_local != 'cancelado'
           ), 0
         )::int AS pedidos_hoy,
         op.id AS periodo_abierto_id,
         op.titulo_periodo AS periodo_abierto_titulo,
         COALESCE(op.sueldo_base_congelado, e.sueldo_base, 0)::numeric AS periodo_sueldo_base,
         COALESCE(op.total_adelantos, 0)::numeric AS periodo_total_adelantos,
         COALESCE(op.total_descuentos_carne, 0)::numeric AS periodo_total_carne,
         COALESCE(op.total_bonos, 0)::numeric AS periodo_total_bonos,
         COALESCE(op.saldo_neto, e.sueldo_base, 0)::numeric AS periodo_saldo_neto
       FROM empleados e
       LEFT JOIN LATERAL (
         SELECT id, titulo_periodo, sueldo_base_congelado, total_adelantos,
                total_descuentos_carne, total_bonos, saldo_neto
         FROM empleado_periodos_sueldo
         WHERE empleado_id = e.id AND estado = 'abierto'
         ORDER BY creado_en DESC, id DESC
         LIMIT 1
       ) op ON true
       WHERE e.sucursal_id = $1
       ORDER BY e.rol, e.nombre`,
      [sucursalId]
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Error al obtener empleados:", error.message);
    res.status(500).json({ error: "Error al obtener los empleados de la sucursal" });
  }
};

/**
 * POST /sucursales/:id/empleados
 * Da de alta un nuevo empleado en la sucursal
 */
const createEmpleado = async (req, res) => {
  const { id } = req.params;
  const {
    nombre,
    apodo,
    rol,
    email,
    password,
    telefono,
    activo = true,
    sueldo_base = 0,
    frecuencia_pago = "mensual",
    dia_cierre_habitual = 1,
  } = req.body;

  if (!nombre || !rol) {
    return res.status(400).json({ error: "Nombre y rol son requeridos." });
  }

  const { STAFF_ROLES } = require("../utils/auth");
  const normalizedRol = String(rol).trim().toLowerCase();
  if (!STAFF_ROLES.includes(normalizedRol)) {
    return res.status(400).json({
      error: `Rol inválido. Roles permitidos: ${STAFF_ROLES.join(", ")}.`,
    });
  }

  const validFreq = ["mensual", "quincenal", "semanal"].includes(
    String(frecuencia_pago).toLowerCase()
  )
    ? String(frecuencia_pago).toLowerCase()
    : "mensual";
  const parsedSueldo = Math.max(0, Number(sueldo_base) || 0);
  const parsedDia = Math.min(31, Math.max(1, parseInt(dia_cierre_habitual, 10) || 1));

  try {
    const sucRes = await pool.query(
      `SELECT id FROM sucursales WHERE id::text = $1 OR slug = $1 LIMIT 1`,
      [id]
    );

    if (sucRes.rows.length === 0) {
      return res.status(404).json({ error: "Sucursal no encontrada" });
    }

    const sucursalId = sucRes.rows[0].id;
    const { hashPassword } = require("../utils/auth");
    const passHash = password ? hashPassword(password) : null;

    const result = await pool.query(
      `INSERT INTO empleados (
         nombre, apodo, rol, email, password, sucursal_id, telefono, activo,
         sueldo_base, frecuencia_pago, dia_cierre_habitual
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, nombre, apodo, rol, email, sucursal_id, telefono, activo,
                 sueldo_base, frecuencia_pago, dia_cierre_habitual, creado_en`,
      [
        nombre.trim(),
        apodo ? apodo.trim() : null,
        normalizedRol,
        email ? email.trim().toLowerCase() : null,
        passHash,
        sucursalId,
        telefono || null,
        activo,
        parsedSueldo,
        validFreq,
        parsedDia,
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error("Error al crear empleado:", error.message);
    res.status(500).json({ error: "Error al crear el empleado" });
  }
};

/**
 * PUT /empleados/:id
 * Modifica datos de un empleado (incluyendo rol, sueldo y contraseña asignada por el admin)
 */
const updateEmpleado = async (req, res) => {
  const { id } = req.params;
  const {
    nombre,
    apodo,
    rol,
    email,
    password,
    telefono,
    activo,
    sueldo_base,
    frecuencia_pago,
    dia_cierre_habitual,
  } = req.body;

  try {
    const { hashPassword, STAFF_ROLES } = require("../utils/auth");
    let normalizedRol = rol;
    if (rol !== undefined && rol !== null && String(rol).trim() !== "") {
      normalizedRol = String(rol).trim().toLowerCase();
      if (!STAFF_ROLES.includes(normalizedRol)) {
        return res.status(400).json({
          error: `Rol inválido. Roles permitidos: ${STAFF_ROLES.join(", ")}.`,
        });
      }
    }

    const parsedSueldo =
      sueldo_base !== undefined && sueldo_base !== null && sueldo_base !== ""
        ? Math.max(0, Number(sueldo_base) || 0)
        : null;
    const parsedFreq =
      frecuencia_pago !== undefined &&
      ["mensual", "quincenal", "semanal"].includes(String(frecuencia_pago).toLowerCase())
        ? String(frecuencia_pago).toLowerCase()
        : null;
    const parsedDia =
      dia_cierre_habitual !== undefined && dia_cierre_habitual !== null
        ? Math.min(31, Math.max(1, parseInt(dia_cierre_habitual, 10) || 1))
        : null;

    if (password && password.trim().length > 0) {
      const passHash = hashPassword(password.trim());

      const result = await pool.query(
        `UPDATE empleados
         SET nombre = COALESCE($1, nombre),
             apodo = COALESCE($2, apodo),
             rol = COALESCE($3, rol),
             email = COALESCE($4, email),
             password = $5,
             telefono = COALESCE($6, telefono),
             activo = COALESCE($7, activo),
             sueldo_base = COALESCE($8, sueldo_base),
             frecuencia_pago = COALESCE($9, frecuencia_pago),
             dia_cierre_habitual = COALESCE($10, dia_cierre_habitual)
         WHERE id = $11
         RETURNING id, nombre, apodo, rol, email, sucursal_id, telefono, activo,
                   sueldo_base, frecuencia_pago, dia_cierre_habitual, creado_en`,
        [
          nombre,
          apodo,
          normalizedRol,
          email ? email.trim().toLowerCase() : null,
          passHash,
          telefono,
          activo,
          parsedSueldo,
          parsedFreq,
          parsedDia,
          id,
        ]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: "Empleado no encontrado" });
      }
      return res.json(result.rows[0]);
    }

    const result = await pool.query(
      `UPDATE empleados
       SET nombre = COALESCE($1, nombre),
           apodo = COALESCE($2, apodo),
           rol = COALESCE($3, rol),
           email = COALESCE($4, email),
           telefono = COALESCE($5, telefono),
           activo = COALESCE($6, activo),
           sueldo_base = COALESCE($7, sueldo_base),
           frecuencia_pago = COALESCE($8, frecuencia_pago),
           dia_cierre_habitual = COALESCE($9, dia_cierre_habitual)
       WHERE id = $10
       RETURNING id, nombre, apodo, rol, email, sucursal_id, telefono, activo,
                 sueldo_base, frecuencia_pago, dia_cierre_habitual, creado_en`,
      [
        nombre,
        apodo,
        normalizedRol,
        email ? email.trim().toLowerCase() : null,
        telefono,
        activo,
        parsedSueldo,
        parsedFreq,
        parsedDia,
        id,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Empleado no encontrado" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error("Error al actualizar empleado:", error.message);
    res.status(500).json({ error: "Error al actualizar el empleado" });
  }
};

/**
 * GET /sucursales/:id/cortadores-carga
 * Retorna cortadores de la sucursal con métricas de carga diaria (pedidos activos vs totales)
 */
const getCortadoresConCarga = async (req, res) => {
  const { id } = req.params;

  try {
    const sucRes = await pool.query(
      `SELECT id FROM sucursales WHERE id::text = $1 OR slug = $1 LIMIT 1`,
      [id]
    );

    if (sucRes.rows.length === 0) {
      return res.status(404).json({ error: "Sucursal no encontrada" });
    }

    const sucursalId = sucRes.rows[0].id;

    const result = await pool.query(
      `SELECT 
         e.id, 
         e.nombre, 
         e.apodo, 
         e.rol, 
         e.telefono,
         COALESCE(COUNT(CASE WHEN p.estado_local = 'en_corte' AND p.creado_en >= CURRENT_DATE THEN 1 END), 0)::int AS pedidos_en_corte,
         COALESCE(COUNT(CASE WHEN p.creado_en >= CURRENT_DATE AND p.estado_local != 'cancelado' THEN 1 END), 0)::int AS pedidos_hoy
       FROM empleados e
       LEFT JOIN pedidos p ON p.cortador_id = e.id
       WHERE e.sucursal_id = $1 AND e.activo = true AND e.rol = 'cortador'
       GROUP BY e.id, e.nombre, e.apodo, e.rol, e.telefono
       ORDER BY e.nombre ASC`,
      [sucursalId]
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Error al consultar cortadores con carga:", error);
    res.status(500).json({ error: "Error al consultar cortadores" });
  }
};

/**
 * DELETE /empleados/:id
 * Desactiva o elimina un empleado
 */
const deleteEmpleado = async (req, res) => {
  const { id } = req.params;

  try {
    const result = await pool.query(
      `DELETE FROM empleados WHERE id = $1 RETURNING id`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Empleado no encontrado" });
    }

    res.json({ message: "Empleado eliminado correctamente" });
  } catch (error) {
    console.error("Error al eliminar empleado:", error.message);
    res.status(500).json({ error: "Error al eliminar el empleado" });
  }
};

/**
 * POST /empleados/login
 * Autentica un empleado o administrador del panel
 */
const loginEmpleado = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: "Debe ingresar su correo/usuario y contraseña." });
  }

  const cleanIdent = email.trim().toLowerCase();

  try {
    const result = await pool.query(
      `SELECT e.id, e.nombre, e.apodo, e.rol, e.email, e.password, e.sucursal_id, e.telefono, e.activo,
              COALESCE(e.sueldo_base, 0)::numeric AS sueldo_base,
              COALESCE(e.frecuencia_pago, 'mensual') AS frecuencia_pago,
              s.nombre AS sucursal_nombre, s.slug AS sucursal_slug
       FROM empleados e
       LEFT JOIN sucursales s ON s.id = e.sucursal_id
       WHERE LOWER(TRIM(COALESCE(e.email, ''))) = $1
          OR LOWER(TRIM(COALESCE(e.nombre, ''))) = $1
          OR LOWER(TRIM(COALESCE(e.apodo, ''))) = $1
       LIMIT 1`,
      [cleanIdent]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Credenciales de acceso incorrectas." });
    }

    const emp = result.rows[0];

    if (!emp.activo) {
      return res.status(403).json({ error: "Su cuenta de usuario está desactivada." });
    }

    if (!emp.password) {
      return res.status(401).json({ error: "Usuario sin contraseña asignada. Contacte al administrador." });
    }

    const { verifyPassword, generateToken } = require("../utils/auth");
    let valid = verifyPassword(password, emp.password);

    // Fallback si la contraseña fue insertada como texto plano directamente en la base
    if (!valid && emp.password === password) {
      valid = true;
    }

    if (!valid) {
      return res.status(401).json({ error: "Credenciales de acceso incorrectas." });
    }

    const token = generateToken({
      id: emp.id,
      tipo: "staff",
      email: emp.email,
      nombre: emp.nombre,
      rol: emp.rol,
      sucursal_id: emp.sucursal_id,
    });

    const { password: _, ...userSafe } = emp;

    res.json({
      success: true,
      message: "Sesión iniciada correctamente",
      token,
      user: userSafe,
    });
  } catch (error) {
    console.error("Error en login de empleado:", error);
    res.status(500).json({ error: "Error interno al iniciar sesión." });
  }
};

/**
 * GET /empleados/me
 * Retorna datos del empleado/admin logueado
 */
const getMeEmpleado = async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({ error: "No autorizado." });
  }

  try {
    const result = await pool.query(
      `SELECT e.id, e.nombre, e.apodo, e.rol, e.email, e.sucursal_id, e.telefono, e.activo,
              COALESCE(e.sueldo_base, 0)::numeric AS sueldo_base,
              COALESCE(e.frecuencia_pago, 'mensual') AS frecuencia_pago,
              s.nombre AS sucursal_nombre, s.slug AS sucursal_slug
       FROM empleados e
       LEFT JOIN sucursales s ON s.id = e.sucursal_id
       WHERE e.id = $1 AND e.activo = true
       LIMIT 1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Usuario no encontrado o inactivo." });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error("Error al obtener sesión de empleado:", error);
    res.status(500).json({ error: "Error al consultar usuario." });
  }
};

/**
 * POST /empleados/recuperar-maestro
 * Restablece la contraseña de un admin/empleado usando el PIN Maestro de rescate
 */
const recuperarConMasterPin = async (req, res) => {
  const { email, masterPin, newPassword } = req.body;

  if (!email || !masterPin || !newPassword) {
    return res.status(400).json({ error: "Todos los campos son obligatorios." });
  }

  const expectedPin = process.env.ADMIN_MASTER_PIN;
  if (!expectedPin) {
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json({
        error:
          "La recuperación por PIN Maestro no está habilitada en este servidor.",
      });
    }
  }

  const pinToCompare = expectedPin || "Valette2026Master!";
  const pinBuf = Buffer.from(String(masterPin).trim(), "utf8");
  const expBuf = Buffer.from(String(pinToCompare).trim(), "utf8");
  if (
    pinBuf.length !== expBuf.length ||
    !crypto.timingSafeEqual(pinBuf, expBuf)
  ) {
    return res
      .status(401)
      .json({ error: "El PIN Maestro de rescate es incorrecto." });
  }

  if (newPassword.length < 4) {
    return res.status(400).json({ error: "La nueva contraseña debe tener al menos 4 caracteres." });
  }

  const cleanIdent = email.trim().toLowerCase();

  try {
    const result = await pool.query(
      `SELECT e.id, e.nombre, e.apodo, e.rol, e.email, e.sucursal_id, e.telefono, e.activo,
              s.nombre AS sucursal_nombre, s.slug AS sucursal_slug
       FROM empleados e
       LEFT JOIN sucursales s ON s.id = e.sucursal_id
       WHERE LOWER(TRIM(COALESCE(e.email, ''))) = $1
          OR LOWER(TRIM(COALESCE(e.nombre, ''))) = $1
          OR LOWER(TRIM(COALESCE(e.apodo, ''))) = $1
       LIMIT 1`,
      [cleanIdent]
    );

    let emp = result.rows[0] || null;
    const { hashPassword, generateToken } = require("../utils/auth");
    const newHash = hashPassword(newPassword);

    if (!emp) {
      const superAdminEmail = (
        process.env.SUPER_ADMIN_EMAIL || "juancnunz.contacto@gmail.com"
      )
        .trim()
        .toLowerCase();

      if (cleanIdent === superAdminEmail) {
        const created = await pool.query(
          `INSERT INTO empleados (nombre, apodo, rol, email, password, sucursal_id, activo)
           VALUES ('Juan Núñez', 'Juan', 'propietario', $1, $2, 1, true)
           RETURNING id, nombre, apodo, rol, email, sucursal_id, telefono, activo`,
          [superAdminEmail, newHash]
        );
        emp = created.rows[0];
      } else {
        return res
          .status(404)
          .json({ error: "No se encontró ningún usuario con ese correo o nombre." });
      }
    } else {
      await pool.query(
        `UPDATE empleados SET password = $1, activo = true WHERE id = $2`,
        [newHash, emp.id]
      );
    }

    const token = generateToken({
      id: emp.id,
      tipo: "staff",
      email: emp.email,
      nombre: emp.nombre,
      rol: emp.rol,
      sucursal_id: emp.sucursal_id,
    });

    res.json({
      success: true,
      message: "¡Contraseña restablecida exitosamente!",
      token,
      user: emp,
    });
  } catch (error) {
    console.error("Error al restablecer contraseña con PIN Maestro:", error);
    res.status(500).json({ error: "Error al restablecer la contraseña." });
  }
};

/**
 * PUT /empleados/cambiar-password
 * Permite a un empleado/admin logueado cambiar su contraseña
 */
const cambiarPasswordEmpleado = async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({ error: "No autorizado." });
  }

  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "Debe ingresar la contraseña actual y la nueva." });
  }

  if (newPassword.length < 4) {
    return res.status(400).json({ error: "La nueva contraseña debe tener al menos 4 caracteres." });
  }

  try {
    const result = await pool.query(
      `SELECT id, password FROM empleados WHERE id = $1 LIMIT 1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Usuario no encontrado." });
    }

    const emp = result.rows[0];
    const { verifyPassword, hashPassword } = require("../utils/auth");

    let valid = verifyPassword(currentPassword, emp.password);
    if (!valid && emp.password === currentPassword) {
      valid = true;
    }

    if (!valid) {
      return res.status(400).json({ error: "La contraseña actual no es correcta." });
    }

    const newHash = hashPassword(newPassword);
    await pool.query(`UPDATE empleados SET password = $1 WHERE id = $2`, [newHash, emp.id]);

    res.json({
      success: true,
      message: "¡Tu contraseña fue actualizada correctamente!",
    });
  } catch (error) {
    console.error("Error al cambiar contraseña:", error);
    res.status(500).json({ error: "Error al actualizar contraseña." });
  }
};

module.exports = {
  getEmpleadosBySucursal,
  createEmpleado,
  updateEmpleado,
  deleteEmpleado,
  loginEmpleado,
  getMeEmpleado,
  recuperarConMasterPin,
  cambiarPasswordEmpleado,
  getCortadoresConCarga,
};


