// The demos: one for each industry, all told the same way. Someone asks a few people with
// phones about one place, most of whom are there, and then tries to find out more. The places
// on the map are only a backdrop.

import type { IndustryId } from "../industries/list.ts";

export type Person = {
  name: string;
  group: string;
  where: "in" | "near" | "away"; // in the place asked about, elsewhere in the larger one around it, or outside both
  spot: readonly [east: number, north: number]; // from the middle of the place; see spotOf() for how far 1 is
  about: string; // "Asha is …"
  hides?: boolean; // keeps the place private
  before?: "near" | "far"; // where the phone was until halfway: just outside, or kilometres away, which nobody could have come from in time
};

export type Place = { id: string; name: string };

export type Scene = {
  verifierId: string;
  desk: string; // the verifier's name
  organisation: string;
  who: string; // the ones who ask, in a sentence: "the college"
  title: string;
  lead: string;
  step: string; // what asking everybody is called
  purpose: string;
  parts: number; // 1: were you there at some moment? More: in every one of so many parts of the time?
  counts: boolean; // a headcount makes sense, and there are enough people for one
  inner: Place & { the: string; there: string }; // "the hall", "in the hall"
  outer: Place;
  centre: { lat: number; lon: number };
  metres?: number; // the inner place's radius, if it isn't as small as the rules allow
  people: readonly Person[];
};

const FAKE = "at home, 6 km away, with a fake location";

// Spots inside that are well apart on the map.
const SPOTS = [
  [0.3, 0.55],
  [-0.55, 0.2],
  [0.62, -0.5],
  [-0.25, -0.62],
  [-0.05, -0.08],
  [-0.62, 0.72],
  [0.72, 0.1],
] as const;
const OUTSIDE = [-1.05, -0.6] as const;
const ALSO_OUTSIDE = [0.35, 1.15] as const;
const AWAY = [0.9, 0.55] as const;
const FAKED = [0.3, -0.75] as const;
const NEAR_THE_EDGE = [0.7, 0.12] as const;

const inside = (n: number, name: string, group: string, about: string, rest: Pick<Person, "hides"> = {}): Person => ({ name, group, where: "in", spot: SPOTS[n], about, ...rest });
const outside = (name: string, group: string, about: string, spot: Person["spot"] = OUTSIDE): Person => ({ name, group, where: "near", spot, about });
const away = (name: string, group: string, about: string): Person => ({ name, group, where: "away", spot: AWAY, about });
const faking = (name: string, group: string, about: string): Person => ({ name, group, where: "in", spot: FAKED, about, before: "far" });
const cameLate = (name: string, group: string, about: string): Person => ({ name, group, where: "in", spot: NEAR_THE_EDGE, about, before: "near" });

export const SCENES: Record<IndustryId, Scene> = {
  education: {
    verifierId: "demo-college",
    desk: "Demo attendance desk",
    organisation: "Demo College",
    who: "the college",
    title: "Ten students and a college",
    lead: "A college, a hall, and ten students with phones. Take attendance, count heads, then try to find out exactly where someone is.",
    step: "Take attendance",
    purpose: "Attendance",
    parts: 1,
    counts: true,
    inner: { id: "demo-hall", name: "Demo hall", the: "the hall", there: "in the hall" },
    outer: { id: "demo-campus", name: "Demo campus" },
    centre: { lat: 18.939, lon: 72.833 }, // Azad Maidan, Mumbai
    people: [
      inside(0, "Asha", "Second year", "in the hall"),
      inside(1, "Bilal", "Third year", "in the hall"),
      inside(2, "Chitra", "Second year", "in the hall"),
      inside(3, "Dev", "Third year", "in the hall"),
      inside(4, "Esha", "Second year", "in the hall"),
      inside(5, "Farhan", "Third year", "in the hall"),
      inside(6, "Gauri", "Second year", "in the hall, but told the phone to keep that place private", { hides: true }),
      outside("Harsh", "Third year", "in the canteen, outside the hall"),
      away("Imran", "Second year", "at home"),
      faking("Jaya", "Third year", `${FAKE} in the hall`),
    ],
  },
  "home-care": {
    verifierId: "demo-home-care",
    desk: "Demo visits office",
    organisation: "Demo Home Care",
    who: "the office",
    title: "Five carers and their office",
    lead: "A home-care office, a street where clients live, and five carers with phones. Check the visits, then try to find out exactly where someone is.",
    step: "Check the visits",
    purpose: "Home visit",
    parts: 1,
    counts: false,
    inner: { id: "demo-clients-street", name: "Demo clients' street", the: "the clients' street", there: "on the clients' street" },
    outer: { id: "demo-care-district", name: "Demo care district" },
    centre: { lat: 19.077, lon: 72.998 }, // Vashi
    people: [
      inside(0, "Asha", "North team", "with a client on that street"),
      inside(1, "Bilal", "South team", "with a client a few doors on"),
      inside(2, "Chitra", "North team", "with a client there, but told the phone to keep that street private", { hides: true }),
      outside("Dev", "South team", "on the way there"),
      faking("Esha", "North team", `${FAKE} on that street`),
    ],
  },
  construction: {
    verifierId: "demo-site-office",
    desk: "Demo site office",
    organisation: "Demo Builders",
    who: "the site office",
    title: "Ten workers and a site office",
    lead: "A building site and ten workers of three firms, with phones. See who is on site, count heads, then try to find out exactly where someone is.",
    step: "See who is on site",
    purpose: "On site",
    parts: 1,
    counts: true,
    inner: { id: "demo-building-site", name: "Demo building site", the: "the site", there: "on the site" },
    outer: { id: "demo-site-surroundings", name: "Demo surroundings" },
    centre: { lat: 19.066, lon: 72.868 }, // Bandra Kurla Complex
    people: [
      inside(0, "Arun", "Steelwork", "on the crane"),
      inside(1, "Bela", "Electrics", "wiring the ground floor"),
      inside(2, "Chandru", "Steelwork", "unloading beams"),
      inside(3, "Divya", "Site team", "in the site office"),
      inside(4, "Elias", "Electrics", "on the second floor"),
      inside(5, "Firoz", "Site team", "at the gate"),
      inside(6, "Geeta", "Steelwork", "on the site, but told the phone to keep it private", { hides: true }),
      outside("Hari", "Electrics", "at the tea stall across the road"),
      away("Irfan", "Site team", "at another job"),
      faking("Jyoti", "Steelwork", `${FAKE} on the site`),
    ],
  },
  "field-service": {
    verifierId: "demo-dispatch-desk",
    desk: "Demo dispatch desk",
    organisation: "Demo Repairs",
    who: "the dispatch desk",
    title: "Six technicians and a dispatch desk",
    lead: "A repair firm, an office park full of customers, and six technicians with phones. Check the jobs, then try to find out exactly where someone is.",
    step: "Check the jobs",
    purpose: "Service visit",
    parts: 1,
    counts: false,
    inner: { id: "demo-office-park", name: "Demo office park", the: "the office park", there: "in the office park" },
    outer: { id: "demo-service-area", name: "Demo service area" },
    centre: { lat: 19.1176, lon: 72.906 }, // Powai
    people: [
      inside(0, "Anil", "Lifts", "repairing a lift"),
      inside(1, "Bhavna", "Meters", "reading meters"),
      inside(2, "Cyrus", "Cooling", "fixing an air conditioner"),
      inside(6, "Deepa", "Lifts", "at a customer's there, but told the phone to keep the office park private", { hides: true }),
      outside("Edwin", "Cooling", "stuck in traffic outside"),
      faking("Fatima", "Meters", `${FAKE} in the office park`),
    ],
  },
  security: {
    verifierId: "demo-control-room",
    desk: "Demo control room",
    organisation: "Demo Security",
    who: "the control room",
    title: "Six guards and a control room",
    lead: "A warehouse in a port, and six guards with phones. Check that the posts were manned all the time, then try to find out exactly where someone is.",
    step: "Check the posts",
    purpose: "Post",
    parts: 3,
    counts: false,
    inner: { id: "demo-warehouse", name: "Demo warehouse", the: "the warehouse", there: "at the warehouse" },
    outer: { id: "demo-port", name: "Demo port" },
    centre: { lat: 18.95, lon: 72.95 }, // Nhava Sheva
    people: [
      inside(0, "Ajay", "Night shift", "at the north door"),
      inside(1, "Binod", "Night shift", "at the loading bay"),
      inside(3, "Chetan", "Night shift", "at the south door"),
      cameLate("Daya", "Day shift", "at the east door, but only for the last few minutes"),
      outside("Ekta", "Day shift", "on the quay"),
      faking("Faisal", "Night shift", `${FAKE} at the warehouse`),
    ],
  },
  transport: {
    verifierId: "demo-freight-office",
    desk: "Demo freight office",
    organisation: "Demo Freight",
    who: "the freight office",
    title: "Six drivers and a freight office",
    lead: "A depot and six drivers with phones. Prove how long they had to wait, then try to find out exactly where someone is.",
    step: "Prove the waiting time",
    purpose: "Waiting time",
    parts: 3,
    counts: false,
    inner: { id: "demo-depot", name: "Demo depot", the: "the depot", there: "at the depot" },
    outer: { id: "demo-depot-roads", name: "Demo depot roads" },
    centre: { lat: 19.033, lon: 73.063 }, // Kharghar
    people: [
      inside(0, "Amar", "Day tour", "waiting to unload"),
      inside(1, "Baldev", "Day tour", "waiting to unload"),
      inside(2, "Charan", "Night tour", "waiting there, but told the phone to keep the depot private", { hides: true }),
      cameLate("Dinesh", "Night tour", "in the queue, but only for the last few minutes"),
      outside("Emmanuel", "Day tour", "still on the road to the depot"),
      faking("Feroz", "Night tour", `${FAKE} at the depot`),
    ],
  },
  events: {
    verifierId: "demo-crew-office",
    desk: "Demo crew office",
    organisation: "Demo Festival",
    who: "the crew office",
    title: "Ten crew members and a festival",
    lead: "A festival, its main stage, and ten crew members with phones. Check the crew, count heads, then try to find out exactly where someone is.",
    step: "Check the crew",
    purpose: "Crew",
    parts: 1,
    counts: true,
    inner: { id: "demo-main-stage", name: "Demo main stage", the: "the main stage", there: "at the main stage" },
    outer: { id: "demo-festival-grounds", name: "Demo festival grounds" },
    centre: { lat: 19.027, lon: 72.838 }, // Shivaji Park
    people: [
      inside(0, "Anya", "Sound and light", "at the sound desk"),
      inside(1, "Bobby", "Sound and light", "on the light towers"),
      inside(2, "Carol", "Stewards", "at the barrier"),
      inside(3, "Danish", "Stewards", "at the barrier"),
      inside(4, "Ela", "Sound and light", "behind a camera"),
      inside(5, "Fiona", "First aid", "in the first-aid tent"),
      inside(6, "Gopal", "Stewards", "at the stage, but told the phone to keep it private", { hides: true }),
      outside("Hina", "First aid", "at the food stalls"),
      away("Ishaan", "Stewards", "still at the station"),
      faking("Joel", "Stewards", `${FAKE} at the stage`),
    ],
  },
  drills: {
    verifierId: "demo-safety-office",
    desk: "Demo safety office",
    organisation: "Demo Works",
    who: "the safety office",
    title: "Ten workers and a fire drill",
    lead: "A plant, its assembly point, and ten workers with phones. The alarm has gone off. See who has come out, count heads, then try to find out exactly where someone is.",
    step: "See who has come out",
    purpose: "Fire drill",
    parts: 1,
    counts: true,
    inner: { id: "demo-assembly-point", name: "Demo assembly point", the: "the assembly point", there: "at the assembly point" },
    outer: { id: "demo-plant", name: "Demo plant" },
    centre: { lat: 19.076, lon: 73.02 }, // Turbhe
    people: [
      inside(0, "Aditya", "Assembly line", "at the assembly point"),
      inside(1, "Bhumi", "Office", "at the assembly point"),
      inside(2, "Clara", "Office", "at the assembly point"),
      inside(3, "Deepak", "Assembly line", "at the assembly point"),
      inside(4, "Eknath", "Stores", "at the assembly point"),
      inside(5, "Farida", "Stores", "at the assembly point"),
      inside(6, "Girish", "Assembly line", "at the assembly point, but told the phone to keep it private", { hides: true }),
      outside("Heena", "Office", "still in the building"),
      outside("Ivan", "Stores", "still in the stores", ALSO_OUTSIDE),
      away("Jagat", "Assembly line", "on leave"),
    ],
  },
  "public-works": {
    verifierId: "demo-works-office",
    desk: "Demo works office",
    organisation: "Demo Town Council",
    who: "the works office",
    title: "Ten workers and a works office",
    lead: "A town council, a worksite, and ten workers with phones. Take the roll, count heads, then try to find out exactly where someone is.",
    step: "Take the roll",
    purpose: "Work day",
    parts: 1,
    counts: true,
    inner: { id: "demo-worksite", name: "Demo worksite", the: "the worksite", there: "at the worksite" },
    outer: { id: "demo-ward", name: "Demo ward" },
    centre: { lat: 19.2183, lon: 72.9781 }, // Thane
    people: [
      inside(0, "Amina", "Road crew", "laying kerbs"),
      inside(1, "Babu", "Road crew", "laying kerbs"),
      inside(2, "Champa", "Cleaning crew", "clearing the drain"),
      inside(3, "Dilip", "Cleaning crew", "clearing the drain"),
      inside(4, "Elsa", "Road crew", "mixing concrete"),
      inside(5, "Francis", "Road crew", "driving the roller"),
      inside(6, "Gulab", "Cleaning crew", "at the worksite, but told the phone to keep it private", { hides: true }),
      outside("Hema", "Cleaning crew", "fetching tools from the yard"),
      away("Iqbal", "Road crew", "ill at home"),
      faking("Jamuna", "Cleaning crew", `${FAKE} at the worksite`),
    ],
  },
  farming: {
    verifierId: "demo-growers-office",
    desk: "Demo growers' office",
    organisation: "Demo Growers",
    who: "the growers' office",
    title: "Six workers and a growers' office",
    lead: "A farm, one of its fields, and six workers with phones. Check the field work, then try to find out exactly where someone is.",
    step: "Check the field work",
    purpose: "Field work",
    parts: 1,
    counts: false,
    inner: { id: "demo-field", name: "Demo field", the: "the field", there: "in the field" },
    outer: { id: "demo-farm", name: "Demo farm" },
    centre: { lat: 20.08, lon: 73.9 }, // near Nashik
    people: [
      inside(0, "Anand", "Own staff", "pruning vines"),
      inside(1, "Basanti", "Own staff", "pruning vines"),
      inside(2, "Chirag", "Contractor", "driving the sprayer"),
      inside(6, "Durga", "Own staff", "in the field, but told the phone to keep it private", { hides: true }),
      outside("Ela", "Own staff", "in the packing shed"),
      faking("Farooq", "Contractor", `${FAKE} in the field`),
    ],
  },
  insurance: {
    verifierId: "demo-claims-desk",
    desk: "Demo claims desk",
    organisation: "Demo Insurance",
    who: "the claims desk",
    title: "Four surveyors and a claims desk",
    lead: "An insurer, a block of damaged buildings, and four surveyors with phones. Check the visits, then try to find out exactly where someone is.",
    step: "Check the visits",
    purpose: "Survey",
    parts: 1,
    counts: false,
    inner: { id: "demo-damaged-block", name: "Demo damaged block", the: "the damaged block", there: "at the damaged block" },
    outer: { id: "demo-old-town", name: "Demo old town" },
    centre: { lat: 18.5204, lon: 73.8567 }, // Pune
    people: [
      inside(0, "Aditi", "Buildings", "looking at the damage"),
      inside(1, "Bharat", "Buildings", "there, but told the phone to keep the block private", { hides: true }),
      outside("Celia", "Vehicles", "writing the report in a café"),
      faking("Danny", "Vehicles", `${FAKE} at the block`),
    ],
  },
  regions: {
    verifierId: "demo-region-check",
    desk: "Demo region check",
    organisation: "Demo Games",
    who: "the service",
    title: "Eight customers and a service with one licence",
    lead: "A service that may only serve one region, and eight customers with phones. Check the region, then try to find out exactly where someone is.",
    step: "Check the region",
    purpose: "Region check",
    parts: 1,
    counts: false,
    inner: { id: "demo-region", name: "Demo region", the: "the region", there: "in the region" },
    outer: { id: "demo-region-around", name: "Demo wider region" },
    centre: { lat: 18.65, lon: 73.8 },
    metres: 20_000,
    people: [
      inside(0, "Aisha", "Customers", "at home in the region"),
      inside(1, "Ben", "Customers", "at work in the region"),
      inside(2, "Chen", "Customers", "at a friend's in the region"),
      inside(3, "Dora", "Customers", "in a café in the region"),
      inside(6, "Emil", "Customers", "in the region, but told the phone to keep it private", { hides: true }),
      outside("Farah", "Customers", "across the border"),
      away("Gita", "Customers", "on holiday, far away"),
      faking("Hugo", "Customers", "abroad, with a fake location in the region"),
    ],
  },
};
