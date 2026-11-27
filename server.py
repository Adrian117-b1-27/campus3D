from contextlib import contextmanager
from datetime import date
import hashlib
import hmac
import json
import os
import re
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
DB_PATH = os.path.join(DATA_DIR, "campus.db")
JSON_PATH = os.path.join(DATA_DIR, "espacios.json")

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
USAR_POSTGRES = DATABASE_URL.startswith(("postgres://", "postgresql://"))

ADMIN_USER = os.environ.get("ADMIN_USER", "admin")
ADMIN_PASS = os.environ.get("ADMIN_PASS", "Unipamplona2026")
SECRET_KEY = os.environ.get(
    "SESSION_SECRET",
    hashlib.sha256(f"{ADMIN_USER}:{ADMIN_PASS}".encode()).hexdigest(),
)
PORT = int(os.environ.get("PORT", 8001))
MAX_MODELO_BYTES = 25 * 1024 * 1024  # 25 MB máx. por archivo .glb

if USAR_POSTGRES:
    import psycopg
    from psycopg.rows import dict_row


def adaptar_sql(sql):
    return sql.replace("?", "%s") if USAR_POSTGRES else sql


@contextmanager
def obtener_conexion():
    if USAR_POSTGRES:
        conn = psycopg.connect(DATABASE_URL, row_factory=dict_row)
    else:
        os.makedirs(DATA_DIR, exist_ok=True)
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def crear_token(usuario):
    firma = hmac.new(SECRET_KEY.encode(), usuario.encode(), hashlib.sha256).hexdigest()
    return f"{usuario}.{firma}"


def verificar_token(token):
    if "." not in token:
        return False
    usuario, firma = token.rsplit(".", 1)
    esperado = hmac.new(SECRET_KEY.encode(), usuario.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(firma, esperado) and hmac.compare_digest(usuario, ADMIN_USER)


def inicializar_db():
    tipo_binario = "BYTEA" if USAR_POSTGRES else "BLOB"
    with obtener_conexion() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS espacios (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                tipo TEXT NOT NULL,
                ubicacion TEXT NOT NULL,
                servicios TEXT NOT NULL,
                telefono TEXT NOT NULL,
                correo TEXT NOT NULL,
                horario TEXT NOT NULL,
                modelo TEXT NOT NULL,
                activo INTEGER NOT NULL DEFAULT 1,
                actualizado TEXT NOT NULL,
                vistas TEXT NOT NULL DEFAULT '[]'
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS publicaciones (
                id TEXT PRIMARY KEY,
                json_data TEXT NOT NULL,
                actualizado TEXT NOT NULL
            )
            """
        )
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS modelos_3d (
                nombre TEXT PRIMARY KEY,
                contenido {tipo_binario} NOT NULL,
                tamano INTEGER NOT NULL,
                actualizado TEXT NOT NULL
            )
            """
        )

        total = conn.execute("SELECT COUNT(*) AS total FROM espacios").fetchone()["total"]
        if total == 0 and os.path.exists(JSON_PATH):
            with open(JSON_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
            for esp in data.get("espacios", []):
                conn.execute(
                    adaptar_sql(
                        """
                        INSERT INTO espacios (
                            id, nombre, tipo, ubicacion, servicios,
                            telefono, correo, horario, modelo, activo, actualizado, vistas
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """
                    ),
                    (
                        esp["id"].strip().lower(),
                        esp.get("nombre", ""),
                        esp.get("tipo", "Edificio"),
                        esp.get("ubicacion", ""),
                        json.dumps(esp.get("servicios", []), ensure_ascii=False),
                        esp.get("telefono", ""),
                        esp.get("correo", ""),
                        esp.get("horario", ""),
                        esp.get("modelo", f"{esp['id']}.glb"),
                        1 if esp.get("activo", True) else 0,
                        esp.get("actualizado", date.today().isoformat()),
                        json.dumps(esp.get("vistas", []), ensure_ascii=False),
                    ),
                )

        pub_existe = conn.execute(
            "SELECT COUNT(*) AS total FROM publicaciones WHERE id = 'principal'"
        ).fetchone()["total"]
        if pub_existe == 0:
            publicar_json(conn)


def fila_a_dict(row):
    return {
        "id": row["id"],
        "nombre": row["nombre"],
        "tipo": row["tipo"],
        "ubicacion": row["ubicacion"],
        "servicios": json.loads(row["servicios"]),
        "telefono": row["telefono"],
        "correo": row["correo"],
        "horario": row["horario"],
        "modelo": row["modelo"],
        "activo": bool(row["activo"]),
        "actualizado": row["actualizado"],
        "vistas": json.loads(row["vistas"]),
    }


def publicar_json(conn=None):
    def _ejecutar(c):
        filas = c.execute("SELECT * FROM espacios ORDER BY nombre ASC").fetchall()
        payload = {"espacios": [fila_a_dict(f) for f in filas]}
        texto_json = json.dumps(payload, indent=2, ensure_ascii=False)
        hoy = date.today().isoformat()
        c.execute(
            adaptar_sql(
                """
                INSERT INTO publicaciones (id, json_data, actualizado)
                VALUES (?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    json_data = EXCLUDED.json_data,
                    actualizado = EXCLUDED.actualizado
                """
            ),
            ("principal", texto_json, hoy),
        )
        if not USAR_POSTGRES and os.path.isdir(DATA_DIR):
            with open(JSON_PATH, "w", encoding="utf-8") as f:
                f.write(texto_json)
        return len(payload["espacios"])

    if conn is not None:
        return _ejecutar(conn)
    with obtener_conexion() as nueva_conn:
        return _ejecutar(nueva_conn)


def limpiar_nombre_glb(nombre):
    base = os.path.basename(unquote(nombre)).strip().lower()
    if not re.match(r"^[a-z0-9._-]+\.glb$", base):
        return None
    return base


class CampusHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
    }

    def translate_path(self, path):
        rel = urlparse(path).path.lstrip("/")
        if rel == "":
            rel = "visor.html"
        return os.path.join(BASE_DIR, rel)

    def enviar_bytes(self, status, contenido, content_type, cache="no-store"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Length", str(len(contenido)))
        self.end_headers()
        self.wfile.write(contenido)

    def enviar_json(self, status, data):
        cuerpo = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.enviar_bytes(status, cuerpo, "application/json; charset=utf-8", "no-store")

    def leer_json(self):
        largo = int(self.headers.get("Content-Length", "0"))
        if largo <= 0:
            return {}
        return json.loads(self.rfile.read(largo).decode("utf-8"))

    def autenticado(self):
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return False
        return verificar_token(auth.replace("Bearer ", "", 1).strip())

    def do_GET(self):
        ruta = urlparse(self.path).path

        if ruta.endswith((".db", ".py")) or "/." in ruta:
            self.enviar_json(403, {"error": "Acceso denegado"})
            return

        if ruta == "/data/espacios.json":
            with obtener_conexion() as conn:
                fila = conn.execute(
                    "SELECT json_data FROM publicaciones WHERE id = 'principal'"
                ).fetchone()
            if fila:
                self.enviar_bytes(
                    200,
                    fila["json_data"].encode("utf-8"),
                    "application/json; charset=utf-8",
                    "no-store",
                )
                return

        if ruta.startswith("/models/"):
            nombre = limpiar_nombre_glb(ruta[len("/models/"):])
            if nombre:
                with obtener_conexion() as conn:
                    fila = conn.execute(
                        adaptar_sql("SELECT contenido FROM modelos_3d WHERE nombre = ?"),
                        (nombre,),
                    ).fetchone()
                if fila:
                    self.enviar_bytes(
                        200,
                        bytes(fila["contenido"]),
                        "model/gltf-binary",
                        "public, max-age=3600",
                    )
                    return

        if ruta == "/api/espacios":
            if not self.autenticado():
                self.enviar_json(401, {"error": "No autorizado"})
                return
            with obtener_conexion() as conn:
                filas = conn.execute("SELECT * FROM espacios ORDER BY nombre ASC").fetchall()
            self.enviar_json(200, {"espacios": [fila_a_dict(f) for f in filas]})
            return

        if ruta == "/api/modelos":
            if not self.autenticado():
                self.enviar_json(401, {"error": "No autorizado"})
                return
            with obtener_conexion() as conn:
                filas = conn.execute(
                    "SELECT nombre, tamano, actualizado FROM modelos_3d ORDER BY nombre ASC"
                ).fetchall()
            modelos = [
                {
                    "nombre": f["nombre"],
                    "tamano": f["tamano"],
                    "actualizado": f["actualizado"],
                }
                for f in filas
            ]
            self.enviar_json(200, {"modelos": modelos})
            return

        super().do_GET()

    def do_POST(self):
        ruta = urlparse(self.path).path

        if ruta == "/api/login":
            body = self.leer_json()
            user = body.get("usuario", "")
            passwd = body.get("password", "")
            ok_user = hmac.compare_digest(user, ADMIN_USER)
            ok_pass = hmac.compare_digest(passwd, ADMIN_PASS)
            if not (ok_user and ok_pass):
                self.enviar_json(401, {"error": "Usuario o contraseña incorrectos"})
                return
            self.enviar_json(200, {"token": crear_token(user)})
            return

        if ruta == "/api/logout":
            self.enviar_json(200, {"ok": True})
            return

        if not self.autenticado():
            self.enviar_json(401, {"error": "No autorizado"})
            return

        if ruta.startswith("/api/modelos/"):
            nombre = limpiar_nombre_glb(ruta[len("/api/modelos/"):])
            if not nombre:
                self.enviar_json(
                    400,
                    {"error": "Nombre inválido. Usa solo minúsculas, números, guiones y extensión .glb"},
                )
                return
            largo = int(self.headers.get("Content-Length", "0"))
            if largo <= 0 or largo > MAX_MODELO_BYTES:
                self.enviar_json(400, {"error": "El archivo debe pesar entre 1 byte y 25 MB."})
                return
            contenido = self.rfile.read(largo)
            hoy = date.today().isoformat()
            with obtener_conexion() as conn:
                conn.execute(
                    adaptar_sql(
                        """
                        INSERT INTO modelos_3d (nombre, contenido, tamano, actualizado)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(nombre) DO UPDATE SET
                            contenido = EXCLUDED.contenido,
                            tamano = EXCLUDED.tamano,
                            actualizado = EXCLUDED.actualizado
                        """
                    ),
                    (nombre, contenido, len(contenido), hoy),
                )
            self.enviar_json(201, {"ok": True, "nombre": nombre, "tamano": len(contenido)})
            return

        if ruta == "/api/espacios":
            body = self.leer_json()
            esp_id = body.get("id", "").strip().lower()
            if not esp_id or not esp_id.replace("-", "").replace("_", "").isalnum():
                self.enviar_json(400, {"error": "El ID solo puede tener letras, números o guiones"})
                return
            hoy = date.today().isoformat()
            with obtener_conexion() as conn:
                existe = conn.execute(
                    adaptar_sql("SELECT COUNT(*) AS total FROM espacios WHERE id = ?"),
                    (esp_id,),
                ).fetchone()["total"]
                if existe > 0:
                    self.enviar_json(409, {"error": f"Ya existe un espacio con el ID '{esp_id}'"})
                    return
                conn.execute(
                    adaptar_sql(
                        """
                        INSERT INTO espacios (
                            id, nombre, tipo, ubicacion, servicios,
                            telefono, correo, horario, modelo, activo, actualizado, vistas
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """
                    ),
                    (
                        esp_id,
                        body.get("nombre", "").strip(),
                        body.get("tipo", "Edificio").strip(),
                        body.get("ubicacion", "").strip(),
                        json.dumps(body.get("servicios", []), ensure_ascii=False),
                        body.get("telefono", "").strip(),
                        body.get("correo", "").strip(),
                        body.get("horario", "").strip(),
                        body.get("modelo", f"{esp_id}.glb").strip().lower(),
                        1 if body.get("activo", True) else 0,
                        hoy,
                        json.dumps(body.get("vistas", []), ensure_ascii=False),
                    ),
                )
            self.enviar_json(201, {"ok": True, "id": esp_id})
            return

        if ruta == "/api/publicar":
            total = publicar_json()
            self.enviar_json(200, {"ok": True, "total": total})
            return

        self.enviar_json(404, {"error": "Ruta no encontrada"})

    def do_PUT(self):
        ruta = urlparse(self.path).path
        if not self.autenticado():
            self.enviar_json(401, {"error": "No autorizado"})
            return

        if ruta.startswith("/api/espacios/"):
            esp_id = ruta.split("/api/espacios/", 1)[1].strip().lower()
            body = self.leer_json()
            hoy = date.today().isoformat()
            with obtener_conexion() as conn:
                cur = conn.execute(
                    adaptar_sql(
                        """
                        UPDATE espacios SET
                            nombre = ?, tipo = ?, ubicacion = ?, servicios = ?,
                            telefono = ?, correo = ?, horario = ?, modelo = ?,
                            activo = ?, actualizado = ?, vistas = ?
                        WHERE id = ?
                        """
                    ),
                    (
                        body.get("nombre", "").strip(),
                        body.get("tipo", "Edificio").strip(),
                        body.get("ubicacion", "").strip(),
                        json.dumps(body.get("servicios", []), ensure_ascii=False),
                        body.get("telefono", "").strip(),
                        body.get("correo", "").strip(),
                        body.get("horario", "").strip(),
                        body.get("modelo", f"{esp_id}.glb").strip().lower(),
                        1 if body.get("activo", True) else 0,
                        hoy,
                        json.dumps(body.get("vistas", []), ensure_ascii=False),
                        esp_id,
                    ),
                )
                if cur.rowcount == 0:
                    self.enviar_json(404, {"error": "Espacio no encontrado"})
                    return
            self.enviar_json(200, {"ok": True})
            return

        self.enviar_json(404, {"error": "Ruta no encontrada"})

    def do_PATCH(self):
        ruta = urlparse(self.path).path
        if not self.autenticado():
            self.enviar_json(401, {"error": "No autorizado"})
            return

        if ruta.startswith("/api/espacios/") and ruta.endswith("/estado"):
            esp_id = ruta[len("/api/espacios/"):-len("/estado")].strip().lower()
            body = self.leer_json()
            activo = 1 if body.get("activo", True) else 0
            hoy = date.today().isoformat()
            with obtener_conexion() as conn:
                cur = conn.execute(
                    adaptar_sql("UPDATE espacios SET activo = ?, actualizado = ? WHERE id = ?"),
                    (activo, hoy, esp_id),
                )
                if cur.rowcount == 0:
                    self.enviar_json(404, {"error": "Espacio no encontrado"})
                    return
            self.enviar_json(200, {"ok": True, "activo": bool(activo)})
            return

        self.enviar_json(404, {"error": "Ruta no encontrada"})

    def do_DELETE(self):
        ruta = urlparse(self.path).path
        if not self.autenticado():
            self.enviar_json(401, {"error": "No autorizado"})
            return

        if ruta.startswith("/api/modelos/"):
            nombre = limpiar_nombre_glb(ruta[len("/api/modelos/"):])
            if not nombre:
                self.enviar_json(400, {"error": "Nombre inválido"})
                return
            with obtener_conexion() as conn:
                conn.execute(adaptar_sql("DELETE FROM modelos_3d WHERE nombre = ?"), (nombre,))
            self.enviar_json(200, {"ok": True})
            return

        self.enviar_json(404, {"error": "Ruta no encontrada"})


if __name__ == "__main__":
    inicializar_db()
    modo_bd = "PostgreSQL (Neon/Externa)" if USAR_POSTGRES else "SQLite local"
    print(f"Base de datos activa: {modo_bd}")
    print(f"Servidor activo en http://localhost:{PORT}")
    server = ThreadingHTTPServer(("0.0.0.0", PORT), CampusHandler)
    server.serve_forever()