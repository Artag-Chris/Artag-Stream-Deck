import type {
  DaVinciVideoBrief,
  DaVinciVideoFormat,
  DaVinciVideoScene,
} from '@artag/contracts';

/**
 * Pure structured storyboard generator for the AI Video Factory.
 * Produces ready-to-paste prompts for Canva thumbnails, InVideo / Remotion B-roll,
 * YouTube chapters, and multi-cam DaVinci editing plans.
 */
export function buildVideoBrief(
  rawTopic: string,
  format: DaVinciVideoFormat
): DaVinciVideoBrief {
  const topic = rawTopic.trim().slice(0, 180) || 'Cómo armé mi ecosistema Artag Stream Deck';
  const isShort = format === 'short_vertical';

  const scenes: DaVinciVideoScene[] = isShort
    ? [
        {
          timecode: '00:00',
          label: 'Hook visual (3 s)',
          source: 'A-Cam',
          notes: `Frase directa que detiene el scroll sobre: "${topic}". Zoom rápido.`,
        },
        {
          timecode: '00:04',
          label: 'El problema',
          source: 'B-Roll IA',
          notes: 'Plano dinámico mostrando lo lento/caro de la solución tradicional.',
        },
        {
          timecode: '00:14',
          label: 'Demo real funcionando',
          source: 'Pantalla PC',
          notes: `Muestra el resultado en vivo en Artag Stream Deck / OBS (${topic}).`,
        },
        {
          timecode: '00:42',
          label: 'Resultado final + CTA',
          source: 'A-Cam',
          notes: 'Cierre rápido: pregunta para comentarios y seguir para parte 2.',
        },
      ]
    : [
        {
          timecode: '00:00',
          label: 'Intro & Hook',
          source: 'A-Cam',
          notes: `Abre con el resultado final funcionando y promete resolver: "${topic}".`,
        },
        {
          timecode: '00:35',
          label: 'Contexto y objetivo',
          source: 'B-Roll IA',
          notes: 'Explica qué problema resolvemos y qué piezas usamos (PC, Android, OBS, DaVinci).',
        },
        {
          timecode: '01:30',
          label: 'Arquitectura / Plan',
          source: 'Pantalla PC',
          notes: 'Diagrama claro en pantalla con flechas y nombres cortos.',
        },
        {
          timecode: '03:15',
          label: 'Implementación y demo real',
          source: 'B-Cam',
          notes: `Toma de escritorio / dispositivos reales mostrando "${topic}" paso a paso.`,
        },
        {
          timecode: '06:00',
          label: 'Pruebas y lecciones aprendidas',
          source: 'Pantalla PC',
          notes: 'Muestra los errores reales que aparecieron y cómo se solucionaron.',
        },
        {
          timecode: '07:45',
          label: 'Cierre y siguiente episodio',
          source: 'A-Cam',
          notes: 'Resumen en 20 s y adelanto del próximo video de la serie.',
        },
      ];

  const chaptersText = scenes.map((s) => `${s.timecode} ${s.label}`).join('\n');

  const title = isShort
    ? `${topic} en 60 segundos ⚡`
    : `${topic} — Guía paso a paso (Sin rodeos)`;

  const hook = isShort
    ? `¿Sabías que puedes lograr "${topic}" usando dispositivos que ya tienes en casa? Mira esto.`
    : `Hoy te muestro cómo construí "${topic}" de cero, qué salió mal en el camino y cómo dejarlo funcionando en vivo.`;

  const thumbnailPrompt = isShort
    ? `Portada vertical 9:16 de alto contraste, estilo tech moderno oscuro con acentos cian y naranja, texto corto grande (3 palabras): "${topic.slice(0, 32)}", foco nítido y rim light.`
    : `Miniatura YouTube 16:9 ultra llamativa, fondo oscuro de estudio tech con luz naranja/cian, composición limpia con dispositivo principal a la izquierda y texto grande legible a la derecha: "${topic.slice(0, 36)}".`;

  const invideoPrompt = isShort
    ? `Crea un video vertical 9:16 de 50 segundos con ritmo rápido, música electrónica suave, subtítulos grandes resaltados y voz en off en español latino sobre: ${topic}. Incluye estas escenas: ${scenes.map((s) => `${s.timecode} ${s.label}: ${s.notes}`).join(' | ')}.`
    : `Crea piezas de B-Roll cinematográfico 16:9 (1080p, estética tech oscura con acentos cian y ámbar, sin texto quemado) para ilustrar un video de YouTube sobre: ${topic}. Escenas clave: ${scenes.map((s) => `${s.label} (${s.notes})`).join(' | ')}.`;

  return {
    topic,
    format,
    title,
    hook,
    thumbnailPrompt,
    invideoPrompt,
    chaptersText,
    scenes,
    createdAt: Date.now(),
  };
}
