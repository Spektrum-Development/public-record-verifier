# Verificador del registro público · Public record verifier

[Español](#español) · [English](#english)

## Español

Comprueba el registro público de una consulta sin depender de quien lo publica: que ninguna entrada
se cambió ni se quitó, que cada día está firmado y que los sellos de tiempo de autoridades
independientes corresponden. La comprobación se hace en tu computadora, sin conexión.

Necesitas [Node.js](https://nodejs.org) 24.2 o posterior. Descarga el archivo `.tgz` de la última
versión publicada en este repositorio y, en la misma carpeta:

```sh
npm install ./public-record-verifier-0.1.0.tgz
npx download-record https://consultaabierta.pa/registro/exportaciones/ registro
npx verify-record --trust 6b0979a389670193375fa9b10eab45a2f848514024402aac89f12feade69387c registro
```

El número que sigue a `--trust` identifica la primera clave de firma de Consulta Abierta. Se publica
aquí, fuera del sitio de la consulta, para que puedas confirmar que la clave es la correcta.

**Qué demuestra:** que lo registrado existía en esa fecha y no se cambió después. **Qué no
demuestra:** que lo que dice un aporte sea cierto, ni que una hoja de cálculo de datos abiertos sea
la original, porque esas hojas no se sellan.

Si faltan los últimos días, el resto se comprueba igual: compara la cantidad de entradas y la última
fecha con las que muestra la [página de Verificación](https://consultaabierta.pa/registro/).

### Opciones

- `--trust <id de la clave>`: la primera clave de firma, obtenida de una fuente distinta del
  registro. Sin esta opción, el verificador confía en la primera clave que publica el registro, y lo
  dice.
- `--timestamp-roots <archivo.pem>`: los certificados raíz de las autoridades de sellado de tiempo,
  obtenidos de las propias autoridades. Sin esta opción, cada sello se comprueba con el certificado
  que trae, y el verificador lo dice.
- `--json`: el informe completo.

El comando termina con el código 0 cuando todo corresponde, 1 cuando algo no corresponde y 2 cuando
el comando está mal escrito. Todos los días, menos el último, deben estar firmados. Los mensajes del
verificador están en inglés.

### Especificación

[`SPEC.md`](SPEC.md), en inglés, describe el registro con el detalle necesario para escribir otro
verificador a partir de ese texto. Es un borrador (`1.0.0-draft`) y todavía no ha tenido una revisión
independiente. Aún no se comprueban las pruebas de OpenTimestamps ni las capturas de las páginas
públicas, que el registro no publica.

### Licencia

MIT. Tiene dos dependencias, ambas para leer los sellos de tiempo: `pkijs` y `asn1js`.

## English

Checks a consultation's public record without relying on whoever publishes it: that no entry was
changed or removed, that each day is signed, and that the timestamps from independent authorities
match. The check runs on your own computer, offline.

You need [Node.js](https://nodejs.org) 24.2 or later. Download the `.tgz` file from this repository's
latest release and, in the same folder:

```sh
npm install ./public-record-verifier-0.1.0.tgz
npx download-record https://consultaabierta.pa/registro/exportaciones/ record
npx verify-record --trust 6b0979a389670193375fa9b10eab45a2f848514024402aac89f12feade69387c record
```

The number after `--trust` identifies Consulta Abierta's first signing key. It is published here,
away from the consultation's site, so you can confirm the key is the right one.

**What it proves:** that what was recorded existed on that date and has not changed since. **What it
does not prove:** that what a contribution says is true, or that an open data spreadsheet is the
original, because those spreadsheets are not sealed.

If the latest days are missing, the rest still checks: compare the number of entries and the last date
with those on the [Verification page](https://consultaabierta.pa/registro/en/).

### Options

- `--trust <key id>`: the first signing key, learned from somewhere other than the record. Without
  it the verifier trusts the first key the record publishes, and says so.
- `--timestamp-roots <file.pem>`: the timestamp authorities' root certificates, fetched from the
  authorities themselves. Without it each timestamp is checked against the certificate it carries,
  and the verifier says so.
- `--json`: the full report.

It exits 0 when everything holds, 1 when anything does not, and 2 when the command was wrong. Every
day but the latest must be signed.

### Specification

[`SPEC.md`](SPEC.md) describes the record completely enough to write another verifier from it. It is
a draft (`1.0.0-draft`) and has not yet been reviewed independently. Not checked yet:
OpenTimestamps proofs and snapshots of the public pages, which the record does not publish.

### Licence

MIT. Two dependencies, both for reading timestamps: `pkijs` and `asn1js`.
