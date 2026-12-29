// The industries there is a setup and a demo for. What each of them holds is in setups.ts and
// ../demo/scenes.ts, which are loaded only where they are shown.

import type { IconName } from "../shared/icons.ts";

export const INDUSTRIES = [
  { id: "education", name: "Schools and colleges", icon: "cap", what: "Lectures, labs, exams and hostels" },
  { id: "home-care", name: "Home care", icon: "heart", what: "Visits to people in their homes" },
  { id: "construction", name: "Construction", icon: "helmet", what: "Crews, subcontractors and deliveries on site" },
  { id: "field-service", name: "Field service", icon: "wrench", what: "Repairs, meter readings and installations" },
  { id: "security", name: "Security", icon: "shield", what: "Guard tours, posts and patrols" },
  { id: "transport", name: "Transport", icon: "truck", what: "Deliveries, depots and waiting times" },
  { id: "events", name: "Events and venues", icon: "ticket", what: "Crew, volunteers and visitor numbers" },
  { id: "drills", name: "Fire drills", icon: "flag", what: "Who has reached the assembly point" },
  { id: "public-works", name: "Public works", icon: "road", what: "Road crews, sanitation and work programmes" },
  { id: "farming", name: "Farming and forestry", icon: "leaf", what: "Fields, plots and contractors" },
  { id: "insurance", name: "Insurance and lending", icon: "clipboard", what: "Surveys, claims and site visits" },
  { id: "regions", name: "Regional rules", icon: "globe", what: "Services and jobs tied to a state or a country" },
] as const satisfies readonly { id: string; name: string; icon: IconName; what: string }[];

export type Industry = (typeof INDUSTRIES)[number];
export type IndustryId = Industry["id"];

// The industry an address is about: "/industries/home-care", "/demo/home-care".
export const industryAt = (path: string): Industry | undefined => INDUSTRIES.find(({ id }) => id === path.split("/")[2]);
