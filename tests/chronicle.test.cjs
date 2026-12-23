"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {filterEvents, eventTownFor, nearestPoint} = require("../dist/app.js");

test("chronicle can read all 180 retained events, newest first, without changing the save", () => {
  const events = Array.from({length:180}, (_, i) => ({day:i+1,type:"nature"}));
  const before = JSON.stringify(events);
  const rows = filterEvents(events,{});
  assert.equal(rows.length,180);
  assert.equal(rows[45],events[134]);
  assert.deepEqual(rows.map(e=>e.day),Array.from({length:180},(_, i)=>180-i));
  assert.equal(JSON.stringify(events),before);
});

test("chronicle intersects inclusive years, category and either associated settlement", () => {
  const trade = {day:360,type:"trade",townIds:[1,2]};
  const nextYear = {day:361,type:"trade",townIds:[1,2]};
  const legacy = {day:360,type:"trade"};
  const weather = {day:1,type:"nature"};
  const world = {day:1,type:"world"};
  const events = [nextYear,trade,legacy,weather,world];
  for(const town of [1,2]){
    assert.deepEqual(filterEvents(events,{first:1,last:1,town,type:"trade"}),[trade]);
    assert.deepEqual(filterEvents(events,{town}),[nextYear,trade]);
  }
  assert.deepEqual(filterEvents(events,{first:1,last:1,type:"trade"}),[trade,legacy]);
  assert.deepEqual(filterEvents(events,{first:2,last:2,town:1,type:"nature"}),[]);
  assert.deepEqual(filterEvents(events,{first:1,last:1}),[trade,legacy,weather,world]);
});

test("chart follows the matching settlement, a sole association, or the world", () => {
  const trade = {type:"trade",townIds:[1,2]};
  assert.equal(eventTownFor(trade,2),2);
  assert.equal(eventTownFor(trade,null),null);
  assert.equal(eventTownFor(trade,3),null);
  assert.equal(eventTownFor({type:"loss",townIds:[3]},null),3);
  assert.equal(eventTownFor({type:"loss"},3),null);
  assert.equal(eventTownFor({type:"nature"},null),null);
});

test("chart chooses exact dates, earlier ties and no point for an empty interval", () => {
  const points = [{day:15},{day:19},{day:25}];
  assert.equal(nearestPoint(points,19),1);
  assert.equal(nearestPoint(points,17),0);
  assert.equal(nearestPoint(points,23),2);
  assert.equal(nearestPoint([],15),-1);
});
