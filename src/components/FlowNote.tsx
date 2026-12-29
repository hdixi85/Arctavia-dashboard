/** Mi van ezen a fülön, és mikor kerül tovább a játék (Dani 2026-12-28: „a projectek jatekok es kereses kozott nem egyertelmu a kulonbseg”). Sorrend: Kereső → Játékok → Tesztelés → Projektek. */
const TEXT = {
  kereso: <><b>Mi találtuk, még nem levelezünk velük.</b> Ha a megkeresett fejlesztő válaszol, a játék átkerül a Játékok fülre.</>,
  jatekok: <><b>Már levelezünk róluk, itt értékeljük őket.</b> „Kell” döntés után az Asztalra veszed, onnantól a Projektek fülön van.</>,
  asztalon: <><b>Amire igent mondtál, és most előkészítjük:</b> teszt, elemzés, időpont a fejlesztővel. Magától ide semmi nem kerül. Ha megegyeztek, a „Futó projekt” gombbal indul el.</>,
  projektek: <><b>Ami már elindult:</b> megegyeztünk, dolgozunk rajta. Az Asztalról kerül ide, amikor te elindítod.</>,
} as const;
export function FlowNote({ at }: { at: keyof typeof TEXT }) {
  return <p className="small muted" style={{ margin: '10px 0' }} data-testid="flow-note">{TEXT[at]}</p>;
}
