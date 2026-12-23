// Gera o PDF de uma proposta sem abrir o editor.
// Uso: node bot/gerar.mjs entrada.json saida.json   (rodar na raiz do repositório)
// entrada: { "proposta": { ...campos de Proposta... }, "precos_pedidos": { "ob.preco.0": "R$ 6.000,00" } }
// saida:   { dados, valores, avisos, pdf_base64 }
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

const [entradaArq, saidaArq] = process.argv.slice(2);
if (!entradaArq || !saidaArq) throw new Error("uso: node bot/gerar.mjs entrada.json saida.json");
const entrada = JSON.parse(await readFile(entradaArq, "utf8"));
const CHROME = process.env.CHROME_BIN || "google-chrome";
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await createServer({ server: { port: 0, host: "127.0.0.1" }, logLevel: "silent" });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}`;
const perfil = await mkdtemp(join(tmpdir(), "cok-"));
let chrome;
try {
  const cfgMod = await server.ssrLoadModule("/src/doc/config.ts");
  const precoMod = await server.ssrLoadModule("/src/doc/pricing.ts");
  const cfg = cfgMod.DEFAULT_CONFIG;
  const nova = cfgMod.novaProposta(cfg);
  const e = entrada.proposta || {};
  const proposta = {
    ...nova,
    menu: cfgMod.menuDoPreset(e.bebidas || "com", cfg),
    menuSubtitulo: cfgMod.subtituloDoPreset(e.bebidas || "com"),
    ...e,
    precos: { ...nova.precos, ...(e.precos || {}) },
    cafeteria: { ...nova.cafeteria, ...(e.cafeteria || {}) },
    servicos: { ...nova.servicos, ...(e.servicos || {}) },
    // valor pedido no grupo vale sobre a tabela
    overrides: { ...(e.overrides || {}), ...(entrada.precos_pedidos || {}) },
  };
  const calculo = precoMod.calcular(proposta, cfg);
  const payload = { proposta, config: cfg, geradoEm: Date.now() };

  chrome = spawn(CHROME, [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--remote-debugging-port=0",
    `--user-data-dir=${perfil}`,
    "about:blank",
  ]);
  const porta = await new Promise((ok, falha) => {
    const limite = setTimeout(() => falha(new Error("Chrome não abriu")), 30000);
    chrome.on("error", falha);
    chrome.stderr.on("data", (d) => {
      const m = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(String(d));
      if (m) {
        clearTimeout(limite);
        ok(m[1]);
      }
    });
  });
  const alvos = await (await fetch(`http://127.0.0.1:${porta}/json/list`)).json();
  const ws = new WebSocket(alvos.find((a) => a.type === "page").webSocketDebuggerUrl);
  await new Promise((ok) => (ws.onopen = ok));
  let id = 0;
  const pendentes = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendentes.has(d.id)) {
      pendentes.get(d.id)(d);
      pendentes.delete(d.id);
    }
  };
  const cdp = (method, params = {}) =>
    new Promise((ok, falha) => {
      const n = ++id;
      pendentes.set(n, (d) => (d.error ? falha(new Error(d.error.message)) : ok(d.result)));
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const js = async (expression) =>
    (await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result
      .value;

  await cdp("Page.enable");
  // a tela de impressão chama window.print() sozinha, o que trava o printToPDF
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.print = () => {}" });
  await cdp("Page.navigate", { url: `${base}/imprimir?fixture=nenhum` });
  await espera(3000);
  await js(`localStorage.setItem("coktelitas.print.v1", ${JSON.stringify(JSON.stringify(payload))})`);
  await cdp("Page.navigate", { url: `${base}/imprimir` });
  let pronto = false;
  for (let i = 0; i < 120 && !pronto; i++) {
    await espera(500);
    pronto = await js(
      `document.querySelector(".doc-print")?.dataset.pronto === "1" && [...document.images].every(i => i.complete && i.naturalWidth > 0)`,
    );
  }
  if (!pronto) throw new Error("A página de impressão não carregou");
  await js("document.fonts.ready.then(() => true)");
  await espera(1500);
  const pdf = await cdp("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
  ws.close();
  // o n8n guarda o PDF numa tabela com pouco espaço: comprime quando houver Ghostscript
  try {
    const bruto = join(perfil, "bruto.pdf");
    const menor = join(perfil, "menor.pdf");
    await writeFile(bruto, Buffer.from(pdf.data, "base64"));
    execFileSync("gs", ["-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=pdfwrite", "-dPDFSETTINGS=/ebook", `-sOutputFile=${menor}`, bruto]);
    pdf.data = (await readFile(menor)).toString("base64");
  } catch {
    // sem Ghostscript o PDF segue sem compressão
  }

  const valores =
    calculo.regime === "openbar"
      ? calculo.openBar.valores
      : calculo.regime === "limitado"
        ? calculo.limitado.totais
        : [calculo.pacoteSemAlcool, calculo.pacoteSemAlcool2];
  await writeFile(
    saidaArq,
    JSON.stringify({
      dados: {
        proposta,
        ano_evento: calculo.ano,
        regime: calculo.regime,
        deslocamento: precoMod.textoDeslocamento(proposta.deslocamento),
      },
      valores,
      avisos: calculo.avisos,
      pdf_base64: pdf.data,
    }),
  );
  console.log(
    JSON.stringify({ regime: calculo.regime, valores, avisos: calculo.avisos, pdf_bytes: Buffer.from(pdf.data, "base64").length }),
  );
} finally {
  chrome?.kill();
  await server.close();
  await rm(perfil, { recursive: true, force: true }).catch(() => {});
}
