'use strict';
/* global rey */
// The Allow pop-up at the bottom of the screen. It never takes keyboard focus, so the app
// Rey is working in keeps it and typing still lands there after you click Allow.

const $ = (id) => document.getElementById(id);
let answered = true;

rey.on('ask:show', ({ kind, title, detail, allow, deny }) => {
  $('ask').dataset.kind = kind === 'offer' ? 'offer' : 'approval';
  $('title').textContent = title;
  $('title').title = title;
  $('detail').textContent = detail || '';
  $('detail').title = detail || '';
  $('allowBtn').textContent = allow || 'Allow';
  $('denyBtn').textContent = deny || 'Stop';
  answered = false;
});

function answer(ok) {
  if (answered) return; // one answer per question, even on a double click
  answered = true;
  rey.answer(ok);
}
$('allowBtn').addEventListener('click', () => answer(true));
$('denyBtn').addEventListener('click', () => answer(false));
