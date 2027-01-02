import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { EditPlan } from '@artag/contracts';
import {
  exportEditPlanToFcpxml,
  parseTimecodeToSec,
  validateEditPlan,
} from '../src/application/modules/videoFactory/fcpxmlExporter.js';

describe('fcpxmlExporter (DaVinci Resolve Free editable timeline)', () => {
  it('parses MM:SS and HH:MM:SS timecodes accurately', () => {
    assert.equal(parseTimecodeToSec('11:28'), 688);
    assert.equal(parseTimecodeToSec('01:02:03'), 3723);
    assert.equal(parseTimecodeToSec('45'), 45);
    assert.throws(() => parseTimecodeToSec('invalid'));
  });

  it('exports valid FCPXML v1.9 with editable asset-clips, markers and muted speed-ramps', () => {
    const plan: EditPlan = {
      id: 'plan-amatsu',
      title: 'Amatsu & Espada Larga <Demo>',
      sourcePath: 'D:\\Videos\\Monster Hunter Rise\\test.mp4',
      format: 'youtube_long',
      fps: 30,
      width: 1920,
      height: 1080,
      sourceDurationSec: 720,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      segments: [
        {
          id: 's1',
          actNumber: 1,
          actTitle: 'Gancho Tornado',
          inSec: 688,
          outSec: 698,
          speed: 1,
          muteSourceAudio: false,
          storyNote: 'Abrir con conflicto',
          overlayText: 'AMATSU - TORMENTA SIN FIN',
          transitionOut: 'zoom_cut',
          zooms: [{ atSec: 691, target: 'top_center', scale: 1.25, note: 'Zoom al vórtice' }],
        },
        {
          id: 's2',
          actNumber: 2,
          actTitle: 'Ruta 4x',
          inSec: 26,
          outSec: 46,
          speed: 4,
          muteSourceAudio: true,
          storyNote: 'Transición rápida sin audio acelerado',
          transitionOut: 'cross_dissolve',
        },
      ],
    };

    assert.deepEqual(validateEditPlan(plan), []);
    const xml = exportEditPlanToFcpxml(plan);

    assert.ok(xml.includes('<fcpxml version="1.9">'));
    assert.ok(xml.includes('Amatsu &amp; Espada Larga &lt;Demo&gt;'));
    assert.ok(xml.includes('offset="300/30s"')); // After 10s segment 1
    assert.ok(xml.includes('duration="150/30s"')); // 20s / 4x = 5s
    assert.ok(xml.includes('<adjust-volume amount="-96dB"/>'));
    assert.ok(xml.includes('ZOOM 1.25x -&gt; top_center'));
    assert.ok(xml.includes('file://localhost/D:/Videos/Monster%20Hunter%20Rise/test.mp4'));
  });

  it('rejects sped-up clips when source audio is not muted (NO_SPED_UP_AUDIO)', () => {
    const badPlan: EditPlan = {
      id: 'bad',
      title: 'Bad Speed Audio',
      sourcePath: 'D:\\Videos\\test.mp4',
      format: 'youtube_long',
      fps: 30,
      width: 1920,
      height: 1080,
      sourceDurationSec: 120,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      segments: [
        {
          id: 's1',
          actNumber: 1,
          actTitle: 'Fast',
          inSec: 10,
          outSec: 30,
          speed: 4,
          muteSourceAudio: false,
          storyNote: 'Mal audio',
          transitionOut: 'cut',
        },
      ],
    };

    const errors = validateEditPlan(badPlan);
    assert.ok(errors.some((e) => e.includes('NO_SPED_UP_AUDIO')));
    assert.throws(() => exportEditPlanToFcpxml(badPlan));
  });
});
