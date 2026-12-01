import { exportPremiere, PREMIERE_LIMITS } from '../export.js';
import { exportAvi, AVI_LIMITS } from '../avi.js';
import { canSaveMp4, exportMp4, mp4VideoSettings, MP4_QUALITIES, MP4_RESOLUTIONS } from '../mp4.js';
import { exportView, planExport } from '../export-range.js';
import { uiMessages } from '../i18n.js';
import { mountExportPreview } from '../export-preview.js';
import { formatAudioTime } from '../audio.js';
import { icon } from '../icons.js';
import { action, elements } from './dom.js';

function labelledControl(title, control) {
  const label = elements('label', '', title);
  label.append(control);
  return label;
}

function mp4QualityControls(project, messages, previous = {}) {
  const panel = elements('div', 'export-quality');
  const custom = elements('div', 'export-fields');
  const preset = elements('select');
  const resolution = elements('select');
  const bitrate = elements('input');
  const summary = elements('p');
  summary.setAttribute('role', 'status');
  for (const value of Object.keys(MP4_QUALITIES)) preset.add(new Option(messages.qualities[value], value));
  const resolutionNames = { original: messages.original, '2160p': messages.ultraHD };
  for (const value of Object.keys(MP4_RESOLUTIONS)) resolution.add(new Option(resolutionNames[value] ?? value, value));
  preset.value = previous.preset ?? 'high';
  resolution.value = previous.resolution ?? 'original';
  const initialBitrate = previous.bitrateMbps ?? Math.round(mp4VideoSettings(project).bitrate / 100_000) / 10;
  Object.assign(bitrate, { type: 'number', min: '0.1', step: 'any', value: Number.isFinite(initialBitrate) ? String(initialBitrate) : '' });
  custom.append(labelledControl(messages.resolution, resolution), labelledControl(messages.bitrate, bitrate));
  panel.append(labelledControl(messages.quality, preset), custom, summary);

  const read = () => ({ preset: preset.value, resolution: resolution.value, bitrateMbps: bitrate.valueAsNumber });
  function refresh() {
    custom.hidden = preset.value !== 'custom';
    try {
      const video = mp4VideoSettings(project, read());
      const compression = preset.value === 'custom'
        ? messages.bitrateHint(video.bitrate / 1_000_000)
        : messages.qualityHint;
      summary.textContent = messages.videoSummary(video.width, video.height, project.fps, compression);
      bitrate.removeAttribute('aria-invalid');
      return true;
    } catch (error) {
      summary.textContent = error.message;
      bitrate.setAttribute('aria-invalid', 'true');
      return false;
    }
  }
  return { panel, read, refresh };
}

function channelCheckbox(container, title, include) {
  const input = Object.assign(elements('input'), { type: 'checkbox', checked: include !== false });
  const label = elements('label');
  label.append(input, elements('span', '', title));
  container.append(label);
  return input;
}

function clipSelect(container, clips, label, placeholder, selected, emptySpeech) {
  const input = elements('select');
  input.add(new Option(placeholder, ''));
  clips.forEach((clip, index) => {
    const preview = (clip.title || clip.text || emptySpeech).replace(/\s+/g, ' ').slice(0, 24);
    input.add(new Option(`${index + 1} · ${preview}`, clip.id));
  });
  input.value = selected || '';
  container.append(labelledControl(label, input));
  return input;
}

function exportFormats(project, supportsMp4, messages) {
  return [
    { label: messages.mp4, glyph: 'film', run: exportMp4, maxFrames: supportsMp4 ? Infinity : 0,
      description: supportsMp4 ? messages.mp4Hint : messages.mp4Unavailable },
    { label: messages.avi, glyph: 'film', run: exportAvi, maxFrames: AVI_LIMITS.frames,
      description: messages.aviHint(formatAudioTime(AVI_LIMITS.frames / project.fps)) },
    { label: messages.premiere, glyph: 'layers', run: exportPremiere, maxFrames: PREMIERE_LIMITS.frames,
      description: messages.premiereHint },
  ];
}

export function createExportDialog(showDialog, notify) {
  let active = null;

  function open(project, previous = {}) {
    const messages = uiMessages().export;
    const body = showDialog(messages.title);
    const channels = elements('div', 'export-channels');
    const shared = channelCheckbox(channels, messages.includeShared, previous.includeShared);
    const wolves = channelCheckbox(channels, messages.includeWolves, previous.includeWolves);
    const fields = elements('div', 'export-fields');
    const first = clipSelect(fields, project.clips, messages.from, messages.first, previous.firstClipId, messages.emptySpeech);
    const last = clipSelect(fields, project.clips, messages.to, messages.last, previous.lastClipId, messages.emptySpeech);
    const summary = elements('p');
    summary.setAttribute('role', 'status');
    body.append(channels);
    if (project.clips.length) body.append(fields);
    body.append(summary);

    const supportsMp4 = canSaveMp4();
    const quality = supportsMp4 ? mp4QualityControls(project, messages, previous.mp4) : null;
    const readRange = () => ({
      firstClipId: first.value, lastClipId: last.value, includeShared: shared.checked, includeWolves: wolves.checked,
      ...(quality && { mp4: quality.read() }),
    });
    const preview = action(messages.preview, false, () => {
      const range = readRange();
      const plan = planExport(project, range);
      mountExportPreview(showDialog(messages.previewTitle(messages.views[exportView(range)])), plan, { elements, action, back: () => open(project, range) });
    });
    body.append(preview);
    if (quality) body.append(quality.panel);

    const choices = exportFormats(project, supportsMp4, messages).map(format => {
      const button = elements('button', 'export-choice');
      button.type = 'button';
      button.innerHTML = icon(format.glyph, 22);
      const caption = elements('span');
      caption.append(elements('strong', '', format.label), elements('small', '', format.description));
      button.append(caption);
      button.onclick = () => run(project, format, readRange());
      body.append(button);
      return { button, format };
    });
    const update = () => {
      const validQuality = quality?.refresh() ?? true;
      try {
        const range = readRange();
        const plan = planExport(project, range);
        const frames = plan.endFrame - plan.startFrame;
        preview.disabled = frames === 0;
        for (const { button, format } of choices) {
          button.disabled = frames === 0 || frames > format.maxFrames || (format.run === exportMp4 && !validQuality);
        }
        if (frames === 0) {
          summary.textContent = messages.emptyRange;
          return;
        }
        let description = `${messages.views[exportView(range)]} · ${formatAudioTime(frames / project.fps)}`;
        if (plan.totalOmitted) description += messages.skipped(plan.totalOmitted);
        if (choices.every(({ format }) => frames > format.maxFrames)) description += messages.overLimit;
        summary.textContent = description;
      } catch (error) {
        preview.disabled = true;
        for (const { button } of choices) button.disabled = true;
        summary.textContent = error.message;
      }
    };
    quality?.panel.addEventListener('input', update);
    for (const input of [first, last, shared, wolves]) input.onchange = update;
    update();
  }

  async function run(project, format, range) {
    if (active) return;
    const messages = uiMessages().export;
    const body = showDialog(messages.exporting(format.label));
    const dialog = body.closest('dialog');
    const status = elements('p', '', messages.preparing);
    status.setAttribute('role', 'status');
    const progress = Object.assign(elements('progress'), { max: 1, value: 0 });
    progress.setAttribute('aria-label', messages.progressLabel);
    const controller = new AbortController();
    const actions = elements('div', 'dialog-actions');
    actions.append(action(messages.cancel, false, () => controller.abort()));
    body.append(status, progress, actions);
    active = controller;
    const adjust = () => open(project, range);
    try {
      const result = await format.run(project, (fraction, message) => {
        progress.value = fraction;
        status.textContent = message;
      }, controller.signal, range);
      if (format.run === exportMp4) adjust();
      else dialog.close();
      notify(messages.finished(result.filename));
    } catch (error) {
      if (controller.signal.aborted) {
        dialog.close();
        notify(messages.cancelled);
      } else if (error.name === 'AbortError' && format.run === exportMp4) {
        adjust();
      } else {
        const failure = showDialog(messages.failed);
        const retry = format.run === exportMp4 ? messages.adjustSettings : messages.adjustRange;
        status.textContent = error.message;
        actions.replaceChildren(action(messages.close, false, () => dialog.close()), action(retry, true, adjust));
        failure.append(status, actions);
      }
    } finally {
      active = null;
    }
  }
  return { open, get busy() { return Boolean(active); }, cancel() { active?.abort(); } };
}
