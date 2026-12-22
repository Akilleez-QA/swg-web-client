// Pure-DOM Voice Chat Channels, Broadcasts & Who-List Social panel renderer.
// Zero unsafe HTML/JS sinks; all text assigned via textContent. Zero external deps.

const TABS = Object.freeze([
  Object.freeze({ id: 'channels', label: 'Voice Channels' }),
  Object.freeze({ id: 'events', label: 'Invites & Broadcasts' }),
  Object.freeze({ id: 'who', label: 'Who List' }),
]);

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function filterObjs(list) {
  return Array.isArray(list) ? list.filter(isObj) : [];
}

function filterPresent(list) {
  return Array.isArray(list) ? list.filter((item) => item !== null && item !== undefined) : [];
}

export function mountVoiceChatSocialPanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const rootBindings = [];
  let dynamicBindings = [];

  function bind(node, event, handler, bucket = rootBindings) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearBindings(bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const { node, event, handler } = bucket[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    bucket.length = 0;
  }

  let activeTab = 'channels';
  let lastSnapshot = null;
  let destroyed = false;

  const root = makeEl(doc, 'section', 'parity-voice-chat-social-panel');
  setData(root, 'parityFeature', 'voice-chat-social');
  if (typeof root.setAttribute === 'function') {
    root.setAttribute('data-parity-feature', 'voice-chat-social');
  }

  // Header with voice status + mute/deafen toggles
  const header = makeEl(doc, 'header', 'pvcs-header');
  const titleEl = makeEl(doc, 'h2', 'pvcs-title', opts.title || 'Voice & Social');
  const statusBadge = makeEl(doc, 'span', 'pvcs-status-badge', 'Unknown');
  setData(statusBadge, 'role', 'voice-status');

  const controls = makeEl(doc, 'div', 'pvcs-controls');
  const muteBtn = makeEl(doc, 'button', 'pvcs-btn pvcs-mute-btn', 'Mute');
  muteBtn.setAttribute('type', 'button');
  muteBtn.setAttribute('aria-pressed', 'false');
  setData(muteBtn, 'action', 'toggle-mute');

  const deafenBtn = makeEl(doc, 'button', 'pvcs-btn pvcs-deafen-btn', 'Deafen');
  deafenBtn.setAttribute('type', 'button');
  deafenBtn.setAttribute('aria-pressed', 'false');
  setData(deafenBtn, 'action', 'toggle-deafen');

  controls.appendChild(muteBtn);
  controls.appendChild(deafenBtn);
  header.appendChild(titleEl);
  header.appendChild(statusBadge);
  header.appendChild(controls);
  root.appendChild(header);

  // Tab strip
  const tabStrip = makeEl(doc, 'div', 'pvcs-tab-strip');
  tabStrip.setAttribute('role', 'tablist');
  const tabButtons = new Map();

  for (let i = 0; i < TABS.length; i += 1) {
    const tab = TABS[i];
    const btn = makeEl(doc, 'button', 'pvcs-tab', tab.label);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', tab.id === activeTab ? 'true' : 'false');
    setData(btn, 'tabId', tab.id);
    bind(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      syncTabButtons();
      renderBody(lastSnapshot);
    });
    tabButtons.set(tab.id, btn);
    tabStrip.appendChild(btn);
  }
  root.appendChild(tabStrip);

  // Active tab bodies
  const channelsSection = makeEl(doc, 'div', 'pvcs-panel pvcs-panel-channels');
  setData(channelsSection, 'panel', 'channels');
  const accountSummary = makeEl(doc, 'div', 'pvcs-account-summary');
  setData(accountSummary, 'role', 'voice-account');
  const channelListEl = makeEl(doc, 'ul', 'pvcs-channel-list');
  setData(channelListEl, 'role', 'channel-list');
  const speakerListEl = makeEl(doc, 'ul', 'pvcs-speaker-list');
  setData(speakerListEl, 'role', 'speaker-list');
  const ownedListEl = makeEl(doc, 'ul', 'pvcs-owned-list');
  setData(ownedListEl, 'role', 'owned-channel-list');
  channelsSection.appendChild(accountSummary);
  channelsSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Channels'));
  channelsSection.appendChild(channelListEl);
  channelsSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Active Speakers'));
  channelsSection.appendChild(speakerListEl);
  channelsSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Owned Channels'));
  channelsSection.appendChild(ownedListEl);

  const eventsSection = makeEl(doc, 'div', 'pvcs-panel pvcs-panel-events');
  setData(eventsSection, 'panel', 'events');
  const roleIconEl = makeEl(doc, 'div', 'pvcs-role-icon');
  setData(roleIconEl, 'role', 'role-icon');
  const broadcastListEl = makeEl(doc, 'ul', 'pvcs-broadcast-list');
  setData(broadcastListEl, 'role', 'broadcast-list');
  const inviteListEl = makeEl(doc, 'ul', 'pvcs-invite-list');
  setData(inviteListEl, 'role', 'invite-list');
  const kickListEl = makeEl(doc, 'ul', 'pvcs-kick-list');
  setData(kickListEl, 'role', 'kick-list');
  const socialListEl = makeEl(doc, 'ul', 'pvcs-social-list');
  setData(socialListEl, 'role', 'social-list');
  eventsSection.appendChild(roleIconEl);
  eventsSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Broadcasts'));
  eventsSection.appendChild(broadcastListEl);
  eventsSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Invites'));
  eventsSection.appendChild(inviteListEl);
  eventsSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Kicks'));
  eventsSection.appendChild(kickListEl);
  eventsSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Social Emotes'));
  eventsSection.appendChild(socialListEl);

  const whoSection = makeEl(doc, 'div', 'pvcs-panel pvcs-panel-who');
  setData(whoSection, 'panel', 'who');
  const filterBar = makeEl(doc, 'div', 'pvcs-filter-bar');

  const nameInput = makeEl(doc, 'input', 'pvcs-filter-name');
  nameInput.setAttribute('type', 'text');
  nameInput.setAttribute('placeholder', 'Filter name...');
  nameInput.setAttribute('aria-label', 'Filter by name');
  setData(nameInput, 'filter', 'name');

  const planetInput = makeEl(doc, 'input', 'pvcs-filter-planet');
  planetInput.setAttribute('type', 'text');
  planetInput.setAttribute('placeholder', 'Planet...');
  planetInput.setAttribute('aria-label', 'Filter by planet');
  setData(planetInput, 'filter', 'planet');

  const profInput = makeEl(doc, 'input', 'pvcs-filter-profession');
  profInput.setAttribute('type', 'text');
  profInput.setAttribute('placeholder', 'Profession...');
  profInput.setAttribute('aria-label', 'Filter by profession');
  setData(profInput, 'filter', 'profession');

  const lfgLabel = makeEl(doc, 'label', 'pvcs-filter-lfg-label');
  const lfgCheck = makeEl(doc, 'input', 'pvcs-filter-lfg');
  lfgCheck.setAttribute('type', 'checkbox');
  lfgCheck.setAttribute('aria-label', 'LFG only');
  setData(lfgCheck, 'filter', 'lfgOnly');
  lfgLabel.appendChild(lfgCheck);
  lfgLabel.appendChild(makeEl(doc, 'span', 'pvcs-lfg-text', 'LFG Only'));

  filterBar.appendChild(nameInput);
  filterBar.appendChild(planetInput);
  filterBar.appendChild(profInput);
  filterBar.appendChild(lfgLabel);

  const whoCountEl = makeEl(doc, 'div', 'pvcs-who-count', '0 results');
  setData(whoCountEl, 'role', 'who-count');
  const whoListEl = makeEl(doc, 'ul', 'pvcs-who-list');
  setData(whoListEl, 'role', 'who-list');
  const matchListEl = makeEl(doc, 'ul', 'pvcs-match-list');
  setData(matchListEl, 'role', 'match-list');

  whoSection.appendChild(filterBar);
  whoSection.appendChild(whoCountEl);
  whoSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'Who List'));
  whoSection.appendChild(whoListEl);
  whoSection.appendChild(makeEl(doc, 'h3', 'pvcs-subhead', 'LFG / Character Matches'));
  whoSection.appendChild(matchListEl);

  const body = makeEl(doc, 'div', 'pvcs-body');
  body.appendChild(channelsSection);
  body.appendChild(eventsSection);
  body.appendChild(whoSection);
  root.appendChild(body);

  function syncTabButtons() {
    for (const [id, btn] of tabButtons.entries()) {
      const selected = id === activeTab;
      btn.className = selected ? 'pvcs-tab pvcs-tab-active' : 'pvcs-tab';
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
    channelsSection.hidden = activeTab !== 'channels';
    eventsSection.hidden = activeTab !== 'events';
    whoSection.hidden = activeTab !== 'who';
  }

  function emitFilter() {
    if (destroyed || typeof runtime?.setWhoFilter !== 'function') return;
    runtime.setWhoFilter({
      name: String(nameInput.value ?? ''),
      planet: String(planetInput.value ?? ''),
      profession: String(profInput.value ?? ''),
      lfgOnly: Boolean(lfgCheck.checked),
    });
  }

  bind(muteBtn, 'click', () => {
    if (destroyed || typeof runtime?.setMuted !== 'function') return;
    const current = Boolean(lastSnapshot?.voice?.muted);
    runtime.setMuted(!current);
  });

  bind(deafenBtn, 'click', () => {
    if (destroyed || typeof runtime?.setDeafened !== 'function') return;
    const current = Boolean(lastSnapshot?.voice?.deafened);
    runtime.setDeafened(!current);
  });

  bind(nameInput, 'input', emitFilter);
  bind(planetInput, 'input', emitFilter);
  bind(profInput, 'input', emitFilter);
  bind(lfgCheck, 'change', emitFilter);

  function renderChannels(voice) {
    clearBindings(dynamicBindings);
    clearChildren(channelListEl);
    clearChildren(speakerListEl);
    clearChildren(ownedListEl);

    const v = isObj(voice) ? voice : {};
    const account = isObj(v.account) ? v.account : null;
    if (account) {
      accountSummary.textContent = account.ok
        ? `Account: ${account.loginName || 'ready'} @ ${account.connectionServerAddress || 'unknown'}${account.hasPassword ? ' (token redacted)' : ''}`
        : `Account error: ${account.resultName || 'GAR_FAILURE'}`;
    } else {
      accountSummary.textContent = 'Account: not loaded';
    }

    const channels = filterObjs(v.channels);
    if (channels.length === 0) {
      channelListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No active channels'));
    } else {
      for (let i = 0; i < channels.length; i += 1) {
        const ch = channels[i];
        const li = makeEl(doc, 'li', ch.selected ? 'pvcs-channel-item pvcs-selected' : 'pvcs-channel-item');
        const btn = makeEl(
          doc,
          'button',
          'pvcs-channel-select',
          `${ch.displayName || ch.name}${ch.isModerator ? ' [MOD]' : ''}${ch.hasPassword ? ' [LOCK]' : ''}`,
        );
        btn.setAttribute('type', 'button');
        setData(btn, 'channelName', ch.name);
        bind(btn, 'click', () => {
          if (destroyed || typeof runtime?.selectChannel !== 'function') return;
          runtime.selectChannel(ch.name);
        }, dynamicBindings);
        li.appendChild(btn);
        if (ch.announceText) {
          li.appendChild(makeEl(doc, 'span', 'pvcs-channel-announce', ch.announceText));
        }
        channelListEl.appendChild(li);
      }
    }

    const speakers = filterObjs(v.activeSpeakers);
    if (speakers.length === 0) {
      speakerListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No active speakers'));
    } else {
      for (let i = 0; i < speakers.length; i += 1) {
        const sp = speakers[i];
        const label = sp.channelName ? `${sp.speakerId} (${sp.channelName})` : sp.speakerId;
        speakerListEl.appendChild(makeEl(doc, 'li', 'pvcs-speaker-item', label));
      }
    }

    const owned = filterObjs(v.ownedChannels);
    if (owned.length === 0) {
      ownedListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No owned channels'));
    } else {
      for (let i = 0; i < owned.length; i += 1) {
        const ch = owned[i];
        const flagsText = `${ch.isPublic ? 'public' : 'private'}${ch.persistent ? ', persistent' : ''}`;
        ownedListEl.appendChild(makeEl(doc, 'li', 'pvcs-owned-item', `${ch.roomName} (${flagsText})`));
      }
    }
  }

  function renderEvents(voice, social) {
    clearChildren(broadcastListEl);
    clearChildren(inviteListEl);
    clearChildren(kickListEl);
    clearChildren(socialListEl);

    const v = isObj(voice) ? voice : {};
    const s = isObj(social) ? social : {};
    const roleIcon = isObj(s.roleIcon) ? s.roleIcon : null;
    roleIconEl.textContent = roleIcon
      ? `Role icon: #${roleIcon.roleIconChoice} (seq ${roleIcon.sequenceId})`
      : 'Role icon: default';

    const broadcasts = filterPresent(v.broadcasts);
    if (broadcasts.length === 0) {
      broadcastListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No broadcasts'));
    } else {
      for (let i = 0; i < broadcasts.length; i += 1) {
        broadcastListEl.appendChild(makeEl(doc, 'li', 'pvcs-broadcast-item', broadcasts[i]));
      }
    }

    const invites = filterObjs(v.invites);
    if (invites.length === 0) {
      inviteListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No invites'));
    } else {
      for (let i = 0; i < invites.length; i += 1) {
        const inv = invites[i];
        const label = `${inv.inviteeName || inv.inviteeId} -> ${inv.channelName} (from ${inv.requester})`;
        inviteListEl.appendChild(makeEl(doc, 'li', 'pvcs-invite-item', label));
      }
    }

    const kicks = filterObjs(v.kicks);
    if (kicks.length === 0) {
      kickListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No kicks'));
    } else {
      for (let i = 0; i < kicks.length; i += 1) {
        const kick = kicks[i];
        const label = `${kick.kickeeName || kick.kickeeId} kicked from ${kick.channelName} (by ${kick.requester})`;
        kickListEl.appendChild(makeEl(doc, 'li', 'pvcs-kick-item', label));
      }
    }

    const socialEvents = filterObjs(s.events);
    if (socialEvents.length === 0) {
      socialListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No social emotes'));
    } else {
      for (let i = 0; i < socialEvents.length; i += 1) {
        const ev = socialEvents[i];
        const label = `${ev.sourceId} -> ${ev.targetId} (type ${ev.socialType})`;
        socialListEl.appendChild(makeEl(doc, 'li', 'pvcs-social-item', label));
      }
    }
  }

  function renderWho(who) {
    clearChildren(whoListEl);
    clearChildren(matchListEl);

    const w = isObj(who) ? who : {};
    const filtered = filterObjs(w.filtered);
    const filteredMatches = filterObjs(w.filteredMatches);
    const totalWho = Number(w.totalWhoCount ?? filtered.length);
    const totalMatches = Number(w.totalMatchesCount ?? filteredMatches.length);
    whoCountEl.textContent = `${filtered.length}/${totalWho} who, ${filteredMatches.length}/${totalMatches} matches`;

    if (filtered.length === 0) {
      whoListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No matching players'));
    } else {
      for (let i = 0; i < filtered.length; i += 1) {
        const entry = filtered[i];
        const details = [entry.name || entry.raw];
        if (entry.planet) details.push(entry.planet);
        if (entry.profession) details.push(entry.profession);
        if (entry.lfg) details.push('LFG');
        whoListEl.appendChild(makeEl(doc, 'li', 'pvcs-who-item', details.join(' | ')));
      }
    }

    if (filteredMatches.length === 0) {
      matchListEl.appendChild(makeEl(doc, 'li', 'pvcs-empty', 'No LFG matches'));
    } else {
      for (let i = 0; i < filteredMatches.length; i += 1) {
        const m = filteredMatches[i];
        const head = `${m.characterName || m.characterId} Lv${m.level} ${m.locationPlanet || 'unknown'}${m.guildAbbrev ? ` <${m.guildAbbrev}>` : ''}${m.lfg ? ' [LFG]' : ''}`;
        const li = makeEl(doc, 'li', 'pvcs-match-item');
        li.appendChild(makeEl(doc, 'div', 'pvcs-match-head', head));
        if (m.biography) {
          li.appendChild(makeEl(doc, 'div', 'pvcs-match-bio', m.biography));
        }
        if (Array.isArray(m.groupMembers) && m.groupMembers.length > 0) {
          li.appendChild(makeEl(doc, 'div', 'pvcs-match-group', `Group size: ${m.groupMembers.length}`));
        }
        matchListEl.appendChild(li);
      }
    }
  }

  function renderBody(snapshot) {
    const voice = isObj(snapshot?.voice) ? snapshot.voice : {};
    const social = isObj(snapshot?.social) ? snapshot.social : {};
    const who = isObj(snapshot?.who) ? snapshot.who : {};
    renderChannels(voice);
    renderEvents(voice, social);
    renderWho(who);
  }

  function update(snapshot) {
    if (destroyed) return;
    lastSnapshot = isObj(snapshot) ? snapshot : null;
    const voice = isObj(lastSnapshot?.voice) ? lastSnapshot.voice : {};
    const statusObj = isObj(voice.status) ? voice.status : null;
    const statusName = statusObj?.statusName ?? 'Unknown';
    statusBadge.textContent = statusObj?.enabled ? 'Voice Enabled' : statusName;
    const isMuted = Boolean(voice.muted);
    const isDeafened = Boolean(voice.deafened);
    muteBtn.textContent = isMuted ? 'Unmute' : 'Mute';
    muteBtn.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
    muteBtn.className = isMuted ? 'pvcs-btn pvcs-mute-btn pvcs-active' : 'pvcs-btn pvcs-mute-btn';
    deafenBtn.textContent = isDeafened ? 'Undeafen' : 'Deafen';
    deafenBtn.setAttribute('aria-pressed', isDeafened ? 'true' : 'false');
    deafenBtn.className = isDeafened ? 'pvcs-btn pvcs-deafen-btn pvcs-active' : 'pvcs-btn pvcs-deafen-btn';

    syncTabButtons();
    renderBody(lastSnapshot);
  }

  let unsubscribe = null;
  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
  }

  container.appendChild(root);
  update(typeof runtime?.getSnapshot === 'function' ? runtime.getSnapshot() : null);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearBindings(dynamicBindings);
    clearBindings(rootBindings);
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
