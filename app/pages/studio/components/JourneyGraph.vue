<template>
  <div class="journey" :class="{ 'is-compact': !roomy }">
    <svg :viewBox="`0 0 ${layout.width} ${layout.height}`" :style="{ maxWidth: `${Math.round(layout.width * (roomy ? 1.45 : 1.25))}px`, margin: '0 auto' }" role="group" :aria-label="t('体验旅程图', 'Journey graph')">
      <defs>
        <marker :id="`${uid}-arrow`" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0 8 4 0 8Z" style="fill: rgba(var(--violet-rgb), 0.75)" />
        </marker>
        <marker :id="`${uid}-arrow-hot`" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0 8 4 0 8Z" style="fill: var(--cyan)" />
        </marker>
      </defs>

      <!-- tiles are drawn back to front so nearer ones overlap farther ones -->
      <g v-for="node in layout.nodes" :key="node.id">
        <g
          class="tile"
          :class="{ 'has-issue': node.issues > 0, 'has-bug': node.bugs > 0, 'is-selected': node.id === selectedState, 'is-current': node.id === currentState }"
          tabindex="0"
          role="button"
          :aria-label="`${node.label}${node.count ? t(`，${node.count} 条发现`, `, ${node.count} findings`) : ''}`"
          @mouseenter="hoverId = node.id"
          @mouseleave="hoverId = ''"
          @focus="hoverId = node.id"
          @blur="hoverId = ''"
          @click="$emit('select', node.stepId)"
          @keydown.enter.prevent="$emit('select', node.stepId)"
          @keydown.space.prevent="$emit('select', node.stepId)"
        >
          <path class="tile__left" :d="node.left" />
          <path class="tile__right" :d="node.right" />
          <path class="tile__top" :d="node.top" />
          <circle v-if="node.id === currentState && live" class="beacon" :cx="node.x" :cy="node.y" r="16" />
          <text class="tile__id" :x="node.x" :y="node.y + 3" text-anchor="middle">{{ node.order }}</text>
          <title>{{ node.label }} · {{ node.url }}</title>
        </g>
        <g v-if="node.count" class="pin" :transform="`translate(${node.x + TW * 0.62}, ${node.y - TH * 0.9})`">
          <circle r="7.5" :fill="node.bugs ? '#ff6b81' : '#f5b454'" />
          <text y="3">{{ node.count }}</text>
        </g>
      </g>

      <path
        v-for="edge in layout.edges"
        :key="edge.key"
        class="edge"
        :class="{ 'is-hot': edge.stepId === selectedStepId }"
        :d="edge.d"
        :marker-end="`url(#${uid}-arrow${edge.stepId === selectedStepId ? '-hot' : ''})`"
      >
        <title>{{ edge.label }}</title>
      </path>

      <!-- names go on top of everything -->
      <g
        v-for="node in layout.nodes"
        :key="`label-${node.id}`"
        class="tile"
        :class="{ 'is-selected': node.id === selectedState, 'is-current': node.id === currentState, 'is-hover': node.id === hoverId }"
        aria-hidden="true"
      >
        <text class="tile__label" :x="node.x" :y="node.y + TH + DEPTH + 13" text-anchor="middle">{{ node.short }}</text>
      </g>
    </svg>
    <div v-if="!layout.nodes.length" class="empty">{{ t('还没有到达任何页面状态', 'No page state reached yet') }}</div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { clip } from '../lib/format';
import { t } from '../lib/i18n';

const props = defineProps({
  session: { type: Object, required: true },
  selectedStepId: String,
  live: Boolean,
  /** wider spacing for the report */
  roomy: Boolean,
});
defineEmits(['select']);

const hoverId = ref('');
const uid = `jg${Math.random().toString(36).slice(2, 8)}`;
// Half-width and half-height of a tile's top face, and the slab thickness.
const TW = 34;
const TH = 17;
const DEPTH = 7;

const selectedState = computed(() => props.session.steps.find((step) => step.id === props.selectedStepId)?.toState);
const currentState = computed(() => props.session.steps.at(-1)?.toState);

const layout = computed(() => {
  const { states, edges, steps, findings } = props.session;
  if (!states.length) return { nodes: [], edges: [], width: 300, height: 60 };

  // Depth of each state = fewest transitions from the first state.
  const out = new Map();
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    if (!out.has(edge.from)) out.set(edge.from, []);
    out.get(edge.from).push(edge.to);
  }
  const depth = new Map([[states[0].id, 0]]);
  const queue = [states[0].id];
  while (queue.length) {
    const id = queue.shift();
    for (const next of out.get(id) || []) {
      if (depth.has(next)) continue;
      depth.set(next, depth.get(id) + 1);
      queue.push(next);
    }
  }
  let deepest = Math.max(0, ...depth.values());
  for (const state of states) if (!depth.has(state.id)) depth.set(state.id, (deepest += 1));

  const rows = new Map();
  const stepX = props.roomy ? 84 : 52;
  const stepY = props.roomy ? 38 : 25;
  const cells = states.map((state, order) => {
    const col = depth.get(state.id);
    const row = rows.get(col) || 0;
    rows.set(col, row + 1);
    return { state, order: order + 1, col, row };
  });
  // Centre each column's rows around the axis so the graph reads left to right.
  for (const cell of cells) cell.offset = cell.row - (rows.get(cell.col) - 1) / 2;

  const lastStepInto = new Map();
  for (const step of steps) lastStepInto.set(step.toState, step.id);
  const stateOfStep = new Map(steps.map((step) => [step.id, step.toState]));
  const counts = new Map();
  for (const finding of findings) {
    const seen = new Set();
    for (const stepId of finding.stepIds) {
      const stateId = stateOfStep.get(stepId);
      if (!stateId || seen.has(stateId)) continue;
      seen.add(stateId);
      const entry = counts.get(stateId) || { count: 0, bugs: 0 };
      entry.count += 1;
      if (finding.perspective === 'engineering') entry.bugs += 1;
      counts.set(stateId, entry);
    }
  }

  const raw = cells.map((cell) => ({
    ...cell,
    // isometric projection: columns recede to the right, rows fan out
    px: (cell.col + cell.offset) * stepX,
    py: (cell.col - cell.offset) * stepY,
  }));
  const minX = Math.min(...raw.map((item) => item.px));
  const maxX = Math.max(...raw.map((item) => item.px));
  const minY = Math.min(...raw.map((item) => item.py));
  const maxY = Math.max(...raw.map((item) => item.py));
  const padX = TW + 26;
  const padTop = TH + 18;

  const nodes = raw
    .map((item) => {
      const x = item.px - minX + padX;
      const y = item.py - minY + padTop;
      const entry = counts.get(item.state.id);
      return {
        id: item.state.id,
        order: item.order,
        label: item.state.label || item.state.title || item.state.url,
        short: clip(item.state.label || item.state.title || '', props.roomy ? 12 : 9),
        url: item.state.url,
        stepId: lastStepInto.get(item.state.id) || item.state.firstStepId,
        x,
        y,
        count: entry?.count || 0,
        bugs: entry?.bugs || 0,
        issues: entry ? entry.count - entry.bugs : 0,
        top: `M${x} ${y - TH} ${x + TW} ${y} ${x} ${y + TH} ${x - TW} ${y}Z`,
        left: `M${x - TW} ${y} ${x} ${y + TH} ${x} ${y + TH + DEPTH} ${x - TW} ${y + DEPTH}Z`,
        right: `M${x + TW} ${y} ${x} ${y + TH} ${x} ${y + TH + DEPTH} ${x + TW} ${y + DEPTH}Z`,
      };
    })
    .sort((a, b) => a.y - b.y);

  const at = new Map(nodes.map((node) => [node.id, node]));
  const seenPairs = new Set();
  const drawn = [];
  for (const edge of edges) {
    const from = at.get(edge.from);
    const to = at.get(edge.to);
    if (!from || !to || edge.from === edge.to) continue;
    const pair = `${edge.from}>${edge.to}`;
    // Keep one line per pair, but let the selected step's own edge win.
    const hot = edge.stepId === props.selectedStepId;
    if (seenPairs.has(pair) && !hot) continue;
    seenPairs.add(pair);
    const back = seenPairs.has(`${edge.to}>${edge.from}`) && pair !== `${edge.to}>${edge.from}`;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const trim = 20;
    const sx = from.x + (dx / length) * trim;
    const sy = from.y + (dy / length) * trim * 0.6;
    const ex = to.x - (dx / length) * trim;
    const ey = to.y - (dy / length) * trim * 0.6;
    // Return trips bow the other way so both directions stay visible.
    const bow = (back ? 16 : -10) * (dx >= 0 ? 1 : -1);
    const mx = (sx + ex) / 2 + (-dy / length) * bow;
    const my = (sy + ey) / 2 + (dx / length) * bow;
    drawn.push({ key: `${pair}:${edge.stepId}`, stepId: edge.stepId, label: edge.label, d: `M${sx.toFixed(1)} ${sy.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}` });
  }

  return {
    nodes,
    edges: drawn,
    width: Math.max(300, maxX - minX + padX * 2),
    height: maxY - minY + padTop + TH + DEPTH + 26,
  };
});
</script>
