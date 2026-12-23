import { describe, expect, it } from "vitest";

import { DEFAULT_CONFIG, menuDoPreset, mesclarConfig, novaProposta } from "./config";
import {
  acrescimo,
  arredondarPacote,
  brlBR,
  calcular,
  calcularOpenBar,
  faixaOpenBar,
  misturaMarcas,
  numBR,
  parseBR,
  parseData,
  regime,
  textoDeslocamento,
} from "./pricing";

const cfg = DEFAULT_CONFIG;

describe("R1 regime", () => {
  it("menos de 70 convidados => limitado; 70 ou mais => open bar", () => {
    expect(regime(20, cfg)).toBe("limitado");
    expect(regime(69, cfg)).toBe("limitado");
    expect(regime(70, cfg)).toBe("openbar");
    expect(regime(null, cfg)).toBe("limitado");
  });
});

describe("R2 open bar (planilha CALCULOS OPEN BAR)", () => {
  it("usa a aba mais próxima", () => {
    expect(faixaOpenBar(90, cfg)).toBe(100);
    expect(faixaOpenBar(125, cfg)).toBe(120);
    expect(faixaOpenBar(190, cfg)).toBe(180);
    expect(faixaOpenBar(230, cfg)).toBe(250);
    expect(faixaOpenBar(800, cfg)).toBe(500);
  });

  it("reproduz as células-base da planilha (2026, 4h)", () => {
    const p = { ...novaProposta(cfg), convidados: 150, duracao: 4, data: "10/03/2026" };
    expect(calcularOpenBar(p, cfg).valores).toEqual([8100, 7400, 6600, 5300]);
    const p2 = { ...p, convidados: 500 };
    expect(calcularOpenBar(p2, cfg).valores).toEqual([26000, 23500, 21000, 17500]);
  });

  it("horas são lineares (base 4h)", () => {
    const p = { ...novaProposta(cfg), convidados: 100, duracao: 2, data: "10/03/2026" };
    expect(calcularOpenBar(p, cfg).valores).toEqual([2800, 2500, 2300, 1800]);
    const p8 = { ...p, duracao: 8 };
    expect(calcularOpenBar(p8, cfg).valores).toEqual([11000, 10000, 9000, 7000]);
  });

  it("acréscimo 2027 por quadrimestre", () => {
    expect(acrescimo("10/02/2027", cfg).pct).toBe(5);
    expect(acrescimo("24/07/2027", cfg).pct).toBe(10);
    expect(acrescimo("01/12/2027", cfg).pct).toBe(15);
    expect(acrescimo("01/12/2026", cfg).pct).toBe(0);
    expect(acrescimo("01/01/2028", cfg).aviso).toMatch(/2028/);
  });

  it("caso real: Alessandra — 90 convidados, 4h, 24/07/2027", () => {
    const p = { ...novaProposta(cfg), convidados: 90, duracao: 4, data: "24/07/2027" };
    const c = calcularOpenBar(p, cfg);
    expect(c.faixa).toBe(100);
    expect(c.acrescimoPct).toBe(10);
    expect(c.valores.map((v) => Math.round(v))).toEqual([6100, 5500, 5000, 3900]);
  });

  it("ajuste geral aplica em todas as opções", () => {
    const p = {
      ...novaProposta(cfg),
      convidados: 100,
      duracao: 4,
      data: "10/03/2026",
      ajuste: { tipo: "pct" as const, valor: -10 },
    };
    expect(calcularOpenBar(p, cfg).valores).toEqual([5000, 4500, 4100, 3200]);
  });
});

describe("R3 limitado (PDF Tallita)", () => {
  it("150/200 unidades × R$16/17/18/20", () => {
    const c = calcular({ ...novaProposta(cfg), convidados: 20 }, cfg);
    expect(c.regime).toBe("limitado");
    expect(c.limitado.totais[0]).toEqual([2400, 2600, 2700, 3000]);
    expect(c.limitado.totais[1]).toEqual([3200, 3400, 3600, 4000]);
  });
});

describe("formatação", () => {
  it("formata em padrão brasileiro", () => {
    expect(numBR(6050)).toBe("6.050,00");
    expect(brlBR(2700)).toBe("R$ 2.700,00");
    expect(parseBR("R$ 1.234,50")).toBe(1234.5);
    expect(parseBR("350")).toBe(350);
    expect(parseBR("")).toBeNull();
  });
});

describe("parâmetros manuais (painel 'Coquetéis página 4')", () => {
  it("força o regime independente do nº de convidados", () => {
    const p = { ...novaProposta(cfg), convidados: 30 };
    expect(calcular(p, cfg).regime).toBe("limitado");
    expect(calcular({ ...p, precos: { ...p.precos, regime: "openbar" } }, cfg).regime).toBe(
      "openbar",
    );
  });

  it("faixa e acréscimo manuais substituem os automáticos", () => {
    const p = { ...novaProposta(cfg), convidados: 90, duracao: 4, data: "24/07/2027" };
    const auto = calcularOpenBar(p, cfg);
    expect(auto.faixa).toBe(100);
    expect(auto.acrescimoPct).toBe(10);
    const manual = calcularOpenBar(
      { ...p, precos: { ...p.precos, faixaOpenBar: 150, acrescimoPct: 0 } },
      cfg,
    );
    expect(manual.faixa).toBe(150);
    expect(manual.acrescimoPct).toBe(0);
    const row = cfg.openBar.faixas.find((f) => f.convidados === 150)!;
    expect(manual.valores[0]).toBeCloseTo(150 * row.pessoa[0], 6);
    // aviso de data só vale quando o acréscimo é automático
    const semData = calcularOpenBar({ ...p, data: "" }, cfg);
    expect(semData.avisos.length).toBeGreaterThan(0);
    expect(
      calcularOpenBar({ ...p, data: "", precos: { ...p.precos, acrescimoPct: 5 } }, cfg).avisos,
    ).toEqual([]);
  });

  it("unidades e R$/unidade manuais no limitado", () => {
    const p = { ...novaProposta(cfg), convidados: 30 };
    const c = calcular(
      {
        ...p,
        precos: {
          ...p.precos,
          limitadoUnidades: [100, null],
          limitadoUnitarios: [null, 20, null, null],
        },
      },
      cfg,
    );
    expect(c.limitado.unidades).toEqual([100, 200]);
    expect(c.limitado.unitarios).toEqual([16, 20, 18, 20]);
    expect(c.limitado.totais[0]).toEqual([1600, 2000, 1800, 2000]);
    expect(c.limitado.totais[1]).toEqual([3200, 4000, 3600, 4000]);
  });
});

describe("valores por ano do evento (seguro, quebra, cafeteria)", () => {
  it("2026 = 350 / 35 / 18; 2027 = 450 / 45 / 20", () => {
    const p26 = { ...novaProposta(cfg), data: "10/12/2026" };
    const c26 = calcular(p26, cfg);
    expect(c26.ano).toBe(2026);
    expect(c26.valoresAno).toEqual({ seguroCopos: 350, quebra: 35, cafeteriaUnitario: 18 });
    expect(c26.cafeteriaTotal).toBe(2700);
    const c27 = calcular({ ...p26, data: "31/07/2027" }, cfg);
    expect(c27.ano).toBe(2027);
    expect(c27.valoresAno).toEqual({ seguroCopos: 450, quebra: 45, cafeteriaUnitario: 20 });
    expect(c27.cafeteriaUnitario).toBe(20);
    expect(c27.cafeteriaTotal).toBe(3000);
  });

  it("ano sem linha usa o último anterior; sem data usa o ano atual; manual vence", () => {
    const p = { ...novaProposta(cfg), data: "01/01/2029" };
    expect(calcular(p, cfg).valoresAno.cafeteriaUnitario).toBe(20);
    const semData = calcular({ ...p, data: "" }, cfg);
    expect(semData.ano).toBe(new Date().getFullYear());
    const manual = calcular({ ...p, cafeteria: { ativo: true, pacote: 150, unitario: 18 } }, cfg);
    expect(manual.cafeteriaUnitario).toBe(18);
    expect(manual.cafeteriaTotal).toBe(2700);
  });
});

describe("data com ano de 2 dígitos", () => {
  it("31/07/27 vale como 2027 (acréscimo, tabela por ano)", () => {
    expect(parseData("31/07/27")).toEqual({ dia: 31, mes: 7, ano: 2027 });
    expect(parseData("31/07/2027")).toEqual({ dia: 31, mes: 7, ano: 2027 });
    expect(parseData("31-07-27")?.ano).toBe(2027);
    expect(parseData("31/07/202")).toBeNull();
    expect(acrescimo("31/07/27", cfg)).toEqual({ pct: 10, aviso: null });
    const c = calcular({ ...novaProposta(cfg), data: "31/07/27", convidados: 90 }, cfg);
    expect(c.ano).toBe(2027);
    expect(c.valoresAno.seguroCopos).toBe(450);
    expect(c.cafeteriaTotal).toBe(3000);
    expect(c.openBar.acrescimoPct).toBe(10);
  });
});

describe("XV anos / drinks sem álcool", () => {
  it("XV anos + 'sem álcool' => regime semAlcool (2 cards), valores digitados, sem tabela", () => {
    const base = novaProposta(cfg);
    const p = { ...base, evento: "XV anos", bebidas: "sem" as const, convidados: 150, duracao: 6 };
    const c = calcular(p, cfg);
    expect(c.regime).toBe("semAlcool");
    expect(c.pacoteSemAlcool2).toBeNull();
    expect(c.limitado.unidades).toEqual([150, 200]); // unidades dos dois cards
    // vale para qualquer evento com menu sem álcool (casamento, aniversário…)
    expect(calcular({ ...p, evento: "Casamento" }, cfg).regime).toBe("semAlcool");
    expect(calcular({ ...p, evento: "Aniversário", convidados: 40 }, cfg).regime).toBe("semAlcool");
    // com álcool ou "com e sem" segue a tabela por convidados
    expect(calcular({ ...p, evento: "Casamento", bebidas: "com_e_sem" }, cfg).regime).toBe(
      "openbar",
    );
    expect(
      calcular({ ...p, evento: "Aniversário", bebidas: "com", convidados: 40 }, cfg).regime,
    ).toBe("limitado");
    expect(c.pacoteSemAlcool).toBeNull();
    expect(c.avisos.some((a) => /dois cards/.test(a))).toBe(true);
    const c1 = calcular({ ...p, precos: { ...p.precos, pacoteSemAlcool: 8500 } }, cfg);
    expect(c1.avisos.some((a) => /dois cards/.test(a))).toBe(true); // falta o 2º
    const c2 = calcular(
      { ...p, precos: { ...p.precos, pacoteSemAlcool: 8500, pacoteSemAlcool2: 10500 } },
      cfg,
    );
    expect(c2.pacoteSemAlcool).toBe(8500);
    expect(c2.pacoteSemAlcool2).toBe(10500);
    expect(c2.avisos).toEqual([]);
    // com álcool continua pela tabela; regime manual vence
    expect(calcular({ ...p, bebidas: "com" }, cfg).regime).toBe("openbar");
    expect(calcular({ ...p, precos: { ...p.precos, regime: "limitado" } }, cfg).regime).toBe(
      "limitado",
    );
  });

  it("menu 'sem álcool' segue o preset na ordem do PDF e sem o marcador (Sem álcool)", () => {
    const menu = menuDoPreset("sem", cfg);
    expect(menu.map((m) => m.nome)).toEqual([
      "COKTELITAS",
      "PANTERA COR DE ROSA S/A",
      "COQUETEL DE FRUTAS",
      "SODA ITALIANA",
      "TROPICANA",
      "SWEET BLUE",
      "PRIMAVERA",
      "APPLE KIWI",
    ]);
    expect(menu.every((m) => !m.alcool)).toBe(true);
    expect(menu.find((m) => m.id === "tropicana")?.ingredientes).toBe(
      "Maracujá, tropical blue e limão.",
    );
    expect(cfg.eventos).toContain("XV anos");
  });

  it("config salva em versão antiga ganha drinks, preset e evento novos", () => {
    const antiga = {
      ...cfg,
      eventos: ["Formatura", "Casamento", "Aniversário", "Corporativo", "Outras festas"],
      catalogo: cfg.catalogo.slice(0, 10),
      presets: { com: cfg.presets.com, comESem: cfg.presets.comESem },
    } as unknown as Partial<typeof cfg>;
    const m = mesclarConfig(antiga);
    expect(m.eventos).toContain("XV anos");
    expect(m.presets.sem).toEqual(cfg.presets.sem);
    expect(m.catalogo.map((x) => x.id)).toContain("apple-kiwi");
    expect(m.catalogo.length).toBe(cfg.catalogo.length);
  });
});

describe("regras de preço do bot", () => {
  const caso = (convidados: number) =>
    calcularOpenBar({ ...novaProposta(cfg), convidados, duracao: 4, data: "10/03/2026" }, cfg);

  it("27 e 70 convidados cobram o mínimo de 70; 90 usa a aba 100; 120 a aba 120", () => {
    expect(caso(27).faixa).toBe(70);
    expect(caso(70).faixa).toBe(70);
    expect(caso(27).valores).toEqual([3900, 3500, 3200, 2500]);
    expect(caso(90).faixa).toBe(100);
    expect(caso(120).faixa).toBe(120);
  });

  it("todas as células da planilha antes de arredondar (abas × horas × opções × acréscimos)", () => {
    const datas = ["10/03/2026", "10/02/2027", "10/06/2027", "10/10/2027"];
    let conferidos = 0;
    for (const f of cfg.openBar.faixas)
      for (let h = 2; h <= 8; h++)
        for (const data of datas) {
          const c = calcularOpenBar(
            { ...novaProposta(cfg), convidados: f.convidados, duracao: h, data },
            cfg,
          );
          const pct = acrescimo(data, cfg).pct;
          c.valoresBase.forEach((v, i) => {
            expect(v).toBeCloseTo(((f.convidados * f.pessoa[i]!) / 4) * h * (1 + pct / 100), 6);
            conferidos++;
          });
        }
    expect(conferidos).toBe(1680);
  });

  it("arredonda para cima em R$ 100", () => {
    expect(arredondarPacote(5534.38)).toBe(5600);
    expect(arredondarPacote(6000)).toBe(6000);
    expect(arredondarPacote(6000.0000000001)).toBe(6000);
  });

  it("mistura de marcas", () => {
    expect(misturaMarcas(5500, 5000)).toBe(5300);
  });

  it("deslocamento", () => {
    expect(textoDeslocamento("")).toBe("A CONFIRMAR");
    expect(textoDeslocamento("R$ R$ 500,00")).toBe("R$ 500,00");
    expect(textoDeslocamento("isento")).toBe("R$ ISENTO");
  });
});
