// What each industry's setup fills in: the limits it starts from and why, what its questions
// are for, and words for the owners of the phones. The sources are in docs/research.md.

import { nextEdition, within, type Draft } from "#core/draft.ts";
import { DEFAULT_POLICY, fullPolicy, registryProblem, type About, type Policy } from "#core/registry.ts";
import type { IndustryId } from "./list.ts";

export type Ask = {
  ask: string; // a question, as somebody in that industry would put it
  gives: string;
  to: "/verifier" | "/verifier/attendance" | "/verifier/schedule" | "/verifier/reports" | "/verifier/headcount" | "/site" | "/check" | "/admin/zones"; // where it's done
};

export type Setup = {
  asks: readonly [Ask, Ask, Ask];
  limits: Partial<Policy>; // those that aren't the usual ones
  why: Partial<Record<keyof Policy, string>>;
  purposes: readonly string[];
  notice: string; // for the owners of the phones, until the admin writes better words
  mind: readonly string[]; // what it can't do there
};

// An industry's setup in a draft: every limit is the industry's, or else the usual one. Zones
// that are there already stay as they are, so if they don't fit the industry's grid or its
// smallest zone, that limit stays as it was, too.
export function setUpFor(draft: Draft, { limits, notice }: Pick<Setup, "limits" | "notice">, who?: About): Draft {
  const wanted: Policy = { ...fullPolicy(DEFAULT_POLICY), ...limits };
  const { gridStep, minRadiusMetres } = draft.policy;
  const ways = [wanted, { ...wanted, minRadiusMetres }, { ...wanted, gridStep }, { ...wanted, gridStep, minRadiusMetres }].map(within);
  const fits = (policy: Policy) => registryProblem(nextEdition({ policy, zones: draft.zones, verifiers: [] }, 0, 0)) === undefined;
  const policy = ways.find(fits) ?? wanted;
  const words = who?.notice ?? draft.about?.notice ?? notice;
  const about = who ? { name: who.name, contact: who.contact, ...(words.trim() && { notice: words }) } : draft.about;
  return { ...draft, policy, ...(about && { about }) };
}

export const SETUPS: Record<IndustryId, Setup> = {
  education: {
    asks: [
      { ask: "Who was in the lecture hall between 10:00 and 10:50?", gives: "One sheet for the whole class, with a proof beside each name.", to: "/verifier/attendance" },
      { ask: "Was this student in the exam hall all the time?", gives: "A proof for each part of the exam, up to twelve.", to: "/verifier/attendance" },
      { ask: "How many people are in the library?", gives: "A number, and nobody's name.", to: "/verifier/headcount" },
    ],
    limits: { gridStep: 500, minRadiusMetres: 75, narrowestMetres: 75, keepDays: 180 },
    why: {
      gridStep: "Zones can be placed to about 55 m, so that one fits a building.",
      minRadiusMetres: "A lecture block fits in a circle 150 m across.",
      keepDays: "A term, and the time to appeal.",
    },
    purposes: ["Attendance", "Exam", "Lab", "Hostel"],
    notice:
      "Your college can ask this phone whether you were in class, in a lab or in an exam. It never sends where you are. Your teachers see the answers. If you don't want to use it, tell them, and your attendance is taken by hand.",
    mind: [
      "A phone in the hall doesn't prove that its owner is there. Keep checking faces in exams.",
      "GPS is weak deep inside a building. A phone without a good fix sends no proof, so leave room for marks by hand.",
      "Some students have no phone, or don't want this. Have another way for them.",
    ],
  },
  "home-care": {
    asks: [
      { ask: "Was the carer at the client's between 9:00 and 9:45?", gives: "Planned visits are asked about by themselves, and each answer has a receipt for whoever pays.", to: "/verifier/schedule" },
      { ask: "Did the carer stay for the whole visit?", gives: "A proof for each part of the visit.", to: "/verifier/schedule" },
      { ask: "Which visits this week have no proof?", gives: "A list for each carer, with what was marked by hand and why.", to: "/verifier/reports" },
    ],
    limits: { budget: 24, phoneDays: 3, acceptLate: true },
    why: {
      budget: "Eight visits a day, with room to ask again.",
      phoneDays: "A phone can still answer after a weekend without signal.",
      acceptLate: "Some homes have no signal. Those records count later, and say that they were late.",
    },
    purposes: ["Home visit", "Handover"],
    notice:
      "Your office can ask this phone whether you were near a client at the time of a visit. It never sends where you are. The office sees the answers, and can show them to the client and to whoever pays for the visit. Set quiet hours under Privacy for the time you aren't working.",
    mind: [
      "Every phone gets the list of zones. Name them by street or by number, never by a client.",
      "Programmes that pay for visits want more than a place and a time, such as the service and the client. Keep those in your care system, next to the receipt.",
      "A visit you mark by hand stays marked as such, with the reason. It never turns into a proof.",
    ],
  },
  construction: {
    asks: [
      { ask: "Who of each firm was on the site this morning?", gives: "One sheet, by firm or by crew.", to: "/verifier/attendance" },
      { ask: "Was the crane operator there during the whole lift?", gives: "A proof for each part of it.", to: "/verifier" },
      { ask: "How many people are on the site now?", gives: "A number for the safety briefing, and nobody's name.", to: "/verifier/headcount" },
    ],
    limits: { phoneDays: 3, acceptLate: true },
    why: {
      phoneDays: "A site can be without signal for days.",
      acceptLate: "Records that come in after the shift still count, and say that they were late.",
    },
    purposes: ["On site", "Delivery", "Safety briefing"],
    notice:
      "The site office can ask this phone whether you were on the site. It never sends where you are, and it doesn't count your hours. The site office and your own firm see the answers. Set quiet hours under Privacy for the time you aren't working.",
    mind: [
      "It shows who was on the site, not the hours they worked. Use it beside the time sheets.",
      "Steel, basements and deep pits hide GPS. A phone without a good fix sends no proof.",
      "A headcount counts the phones that take part. In an emergency, count people.",
    ],
  },
  "field-service": {
    asks: [
      { ask: "Was the technician at the customer's between 9:00 and 12:00?", gives: "Import the day's jobs as a spreadsheet. Each is asked about once its time is over.", to: "/verifier/schedule" },
      { ask: "Can the customer see that somebody came?", gives: "Send the receipt. They can check it without an account.", to: "/check" },
      { ask: "Which jobs have no proof?", gives: "A list for each technician, as a spreadsheet for your own system.", to: "/verifier/reports" },
    ],
    limits: { budget: 24, phoneDays: 3, acceptLate: true },
    why: {
      budget: "A day of ten jobs or so, with room to ask again.",
      phoneDays: "A phone can still answer after a few days without signal.",
      acceptLate: "Cellars and remote places have no signal. Those records count later, and say that they were late.",
    },
    purposes: ["Service visit", "Meter reading", "Installation"],
    notice:
      "The dispatch desk can ask this phone whether you were at a customer's at the time of a job. It never sends where you are or how you got there. A customer can be shown the proof of a visit. Set quiet hours under Privacy for the time you aren't working.",
    mind: [
      "There is no live map, and no record of the way between two jobs. To find the nearest van you need a tracker.",
      "It proves the visit, not the work that was done.",
    ],
  },
  security: {
    asks: [
      { ask: "Did the guard pass the north gate in every hour of the night?", gives: "Plan the tour once and repeat it. Missed checkpoints stand out the next morning.", to: "/verifier/schedule" },
      { ask: "Was the post manned from ten to six?", gives: "A proof for each part of the night, up to twelve.", to: "/verifier" },
      { ask: "Was the guard really at the door?", gives: "A screen at the door shows a changing code, and a proof counts only with that code.", to: "/site" },
    ],
    limits: { gridStep: 500, minRadiusMetres: 50, narrowestMetres: 50, budget: 60, keepDays: 90 },
    why: {
      gridStep: "Checkpoints can be placed to about 55 m.",
      minRadiusMetres: "The checkpoints of one site lie close together.",
      budget: "Six checkpoints an hour, through a night of eight hours.",
      keepDays: "Long enough to look into an incident.",
    },
    purposes: ["Guard tour", "Post", "Patrol"],
    notice:
      "The control room can ask this phone whether you passed a checkpoint or were at your post. While you are on duty, that shows your whole tour. It never sends where you are. Set quiet hours under Privacy for the time you aren't on duty.",
    mind: [
      "With these limits you learn a guard's whole tour. That is what it's for, so tell them.",
      "Checkpoints less than 100 m apart look the same to GPS. Put a site screen at each of those.",
      "It answers afterwards. It raises no alarm.",
    ],
  },
  transport: {
    asks: [
      { ask: "Was the truck at the customer's dock on Tuesday morning?", gives: "A receipt that settles it for both sides.", to: "/verifier" },
      { ask: "How long did it wait at the depot?", gives: "Ask about the whole time, and get a proof for each part of it.", to: "/verifier" },
      { ask: "Did it stay out of the city centre before ten?", gives: "A phone can prove that it was outside a zone, too.", to: "/verifier" },
    ],
    limits: { budget: 30, phoneDays: 3, acceptLate: true },
    why: {
      budget: "In our tests, a driver with 14 stops a day ran into the usual limit of 10.",
      phoneDays: "A phone can still answer after a few days on the road.",
      acceptLate: "Records from roads without signal still count, and say that they were late.",
    },
    purposes: ["Delivery", "Pickup", "Waiting time"],
    notice:
      "The freight office can ask this phone whether you were at a depot or at a customer's. It never sends where you are or which way you drove. A customer can be shown the proof of a delivery. Set quiet hours under Privacy for your rest.",
    mind: [
      "There is no live map. It never shows where a truck is now.",
      "A proof covers a stretch of time, not the minute of arrival. Where minutes count, ask about short stretches.",
    ],
  },
  events: {
    asks: [
      { ask: "How many people are in front of the main stage?", gives: "A number, and nobody's name. Below five it says only that.", to: "/verifier/headcount" },
      { ask: "Were the stewards at their gates when the doors opened?", gives: "One sheet for each crew.", to: "/verifier/attendance" },
      { ask: "Which volunteers were there on all three days?", gives: "A list for certificates and thank-yous.", to: "/verifier/reports" },
    ],
    limits: { gridStep: 500, minRadiusMetres: 75, narrowestMetres: 75, keepDays: 30 },
    why: {
      gridStep: "Stages and gates lie close together, so zones can be placed to about 55 m.",
      minRadiusMetres: "A stage and its crowd fit in a circle 150 m across.",
      keepDays: "Once an event is over and paid for, nobody needs its records.",
    },
    purposes: ["Crew", "Volunteers", "Visitors"],
    notice:
      "The crew office can ask this phone whether you were at your post during the event. It never sends where you are. If you turn headcounts on, your phone is counted without saying whose it is. The answers are deleted after 30 days.",
    mind: [
      "A headcount counts the phones that take part, not the whole crowd. Don't decide by it whether a place is too full.",
      "Phone networks give way in big crowds. Phones then send their records later, and the headcount misses them.",
    ],
  },
  drills: {
    asks: [
      { ask: "Who has come out to the assembly point?", gives: "Ask everybody at once, and those who are missing again a minute later.", to: "/verifier/attendance" },
      { ask: "How many are there?", gives: "A number to hold against the one you counted by hand.", to: "/verifier/headcount" },
      { ask: "How did this drill go, compared with the last one?", gives: "Every drill, with who was there.", to: "/verifier/reports" },
    ],
    limits: { gridStep: 500, minRadiusMetres: 75, narrowestMetres: 75, budget: 30 },
    why: {
      gridStep: "Zones can be placed to about 55 m, to keep the assembly point apart from the building.",
      minRadiusMetres: "A car park or a yard fits in a circle 150 m across.",
      budget: "In a drill you ask the same people every few minutes.",
    },
    purposes: ["Fire drill", "Evacuation drill"],
    notice:
      "In a drill, the safety office can ask this phone whether you have reached the assembly point. It never sends where you are. Only the safety office sees the answers. In a real fire, leave your phone and get out.",
    mind: [
      "Never call off a search because of this list. A phone at the assembly point isn't a person, and a missing proof can be an empty battery.",
      "The phone app has to be open to record, and nobody thinks of that in a real fire. Use it for drills.",
    ],
  },
  "public-works": {
    asks: [
      { ask: "Was each worker at the worksite in the morning, and again in the afternoon?", gives: "Two questions a day, planned for the whole month. No photos of anybody.", to: "/verifier/schedule" },
      { ask: "Was the cleaning crew in this ward today?", gives: "One sheet for each crew.", to: "/verifier/attendance" },
      { ask: "Can an auditor check the roll later?", gives: "Every answer has a receipt that anybody can check.", to: "/check" },
    ],
    limits: { minRadiusMetres: 200, narrowestMetres: 200, pooledMetres: 100, phoneDays: 7, acceptLate: true },
    why: {
      minRadiusMetres: "Worksites along roads and canals are long, and nobody needs to be placed closer than that.",
      pooledMetres: "Offices that share their answers can't place anybody much closer than one of them can.",
      phoneDays: "A week without signal doesn't lose anybody a day.",
      acceptLate: "Records that come in later still count, and say that they were late.",
    },
    purposes: ["Work day", "Cleaning round", "Inspection"],
    notice:
      "The works office can ask this phone whether you were at your worksite, in the morning and in the afternoon. It never sends where you are. If your phone can't answer, tell your supervisor. A day that is written down by hand counts the same.",
    mind: [
      "Never cut somebody's pay only because a proof is missing. Phones break, and not everybody has one. Keep a roll on paper beside it.",
      "One phone stands for one person. Crews that share a phone need the roll on paper.",
    ],
  },
  farming: {
    asks: [
      { ask: "Was the sprayer on this field on the 3rd?", gives: "A receipt for your own records, or for the buyer.", to: "/verifier" },
      { ask: "Was the inspector at every plot of this lot?", gives: "One round for each plot, planned from a spreadsheet.", to: "/verifier/schedule" },
      { ask: "Can we use the plots we have already mapped?", gives: "Import their outlines from a GeoJSON file.", to: "/admin/zones" },
    ],
    limits: { phoneDays: 7, acceptLate: true, keepDays: 1825 },
    why: {
      phoneDays: "A phone can still answer after a week in the fields.",
      acceptLate: "Records from places without signal still count, and say that they were late.",
      keepDays: "Five years, as long as the EU's deforestation rules have traders keep their records.",
    },
    purposes: ["Field work", "Spraying", "Inspection", "Harvest"],
    notice:
      "The growers' office can ask this phone whether you were on a field or a plot. It never sends where you are. Inspectors and buyers can be shown the proof. Set quiet hours under Privacy for the time you aren't working.",
    mind: [
      "It proves that a phone was on the plot, not what was grown or done there.",
      "A zone has eight corners at most. Where a buyer wants the exact outline of a plot, keep that in your own system.",
    ],
  },
  insurance: {
    asks: [
      { ask: "Was the surveyor at the damaged building before writing the report?", gives: "A receipt to file with the report.", to: "/verifier" },
      { ask: "Did the loan officer go to the borrower's shop?", gives: "Planned visits are asked about by themselves.", to: "/verifier/schedule" },
      { ask: "Can head office check that without asking us?", gives: "They open the receipt in their own browser.", to: "/check" },
    ],
    limits: { phoneDays: 7, acceptLate: true, keepDays: 1095 },
    why: {
      phoneDays: "Reports are often written days after the visit.",
      acceptLate: "After a storm there may be no signal. Those records count later, and say that they were late.",
      keepDays: "Three years, for a dispute that comes late. Put in what your contracts say.",
    },
    purposes: ["Survey", "Claim", "Site visit"],
    notice:
      "The claims desk can ask this phone whether you were at a building you reported on. It never sends where you are. The answer is filed with your report. Set quiet hours under Privacy for the time you aren't working.",
    mind: [
      "It proves that a phone was at the building, not that the damage is real.",
      "Ask your own staff. A customer who needs the money can hardly say no, so don't make it a condition for them.",
    ],
  },
  regions: {
    asks: [
      { ask: "Is this customer in the state we have a licence for?", gives: "A proof or no proof, and nothing about where in it.", to: "/verifier" },
      { ask: "On which days did this employee work from this country?", gives: "One question a day, planned ahead. The report adds up the days.", to: "/verifier/schedule" },
      { ask: "Was this phone outside the closed area?", gives: "A phone can prove that it was outside a zone, too.", to: "/verifier" },
    ],
    limits: { gridStep: 10_000, minRadiusMetres: 2000, narrowestMetres: 2000, pooledMetres: 2000, budget: 24 },
    why: {
      gridStep: "A border doesn't have to be placed more closely than to about a kilometre.",
      minRadiusMetres: "Nobody can ask about less than a small town, 4 km across.",
      pooledMetres: "Services that share their answers can't place anybody closer than that, either.",
      budget: "Once an hour, around the clock.",
    },
    purposes: ["Region check", "Working days"],
    notice:
      "This service can ask your phone whether you are in the region it may serve. It never sends where you are, and it can't ask about anything smaller than a small town. If you don't allow it, the service may have to turn you away.",
    mind: [
      "A shape has eight corners at most, so a border is only roughly right. People who live close to it can end up on the wrong side.",
      "Betting and other licensed services need a system that a certified lab has tested. This isn't one.",
      "How many days in a country count, and for what, is for a tax adviser to say.",
    ],
  },
};
