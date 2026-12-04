import { AlternateDiscipline, Discipline } from "../../types/disciplines.js";

// These are content types that we'll treat as disciplines for purposes of approvals. They are listed
// both in the disciplines endpoint and as content types, and can be selected as disciplines for purposes
// of approvals.
export const PSEUDO_DISCIPLINES = [
  {
    code: "research_report",
    counts: {
      books: 0,
      journals: 0,
      pamphlets: 0,
    },
    label: "Research Reports",
    parent: false,
  } as Discipline,
];
// These are content types that we'll treat as disciplines for purposes of approvals, but that
// should not be listed in the disciplines endpoint. They still need to be recognized when they
// appear as content types in the metadata for an item. Example: "mp_research_report" is a
// content type that can appear in the metadata for an item that is otherwise treated as a
// "research_report" (including by Search3) and it should be treated as a pseudo-discipline
// for approval purposes, but it should not be listed in the disciplines endpoint.
export const UNLISTED_PSEUDO_DISCIPLINES: {
  [key: string]: AlternateDiscipline;
} = {
  mp_research_report: {
    code: "mp_research_report",
    label: "MP Research Report",
    alternate_codes: ["research_report"],
  },
};
export const PSEUDO_DISCIPLINE_CODES = [
  ...PSEUDO_DISCIPLINES.map((disc) => disc.code),
];

// Some disciplines may be sensitive in carceral settings. While we don't wish to automatically
// exclude content in those disciplines, we also don't want to foreground them in the user interface.
// The DISCIPLINE_MODIFICATIONS object maps parent disciplines to child disciplines that should be
// treated with caution. These sensitive subjects can then be excluded from frontend filters by bundling
// results with non-sensitive subjects.
// NOTE: Any changes here that involve nested arrays should be carefully reviewed so the
// flattened list of hidden child disciplines remains accurate.
export const MODIFIED_PARENT_DISCIPLINES = {
  "sciencetechstudies-discipline": ["compsci-discipline"],
  "peaceconflictstudies-discipline": [
    "militarystudies-discipline",
    "security-studies-discipline",
  ],
  "womensstudies-discipline": ["genderstudies-discipline"],
};

// The PSEUDO_CHILD_TO_PARENT_DISCIPLINES object maps child disciplines to their corresponding parent disciplines
// as defined in MODIFIED_PARENT_DISCIPLINES. This allows for easy lookup of a parent discipline given a child discipline,
// which allows for assigning discipline approval statuses to the child disciplines.
export const PSEUDO_CHILD_TO_PARENT_DISCIPLINES: Record<string, string> =
  Object.fromEntries(
    Object.entries(MODIFIED_PARENT_DISCIPLINES).flatMap(([parent, children]) =>
      children.map((child) => [child, parent]),
    ),
  );

// The keys from MODIFIED_PARENT_DISCIPLINES represent disciplines that we are coercing into acting
// something like parent disciplines, in that searches that filter for these parents will also include
// the child disciplines listed in MODIFIED_PARENT_DISCIPLINES.
export const PSEUDO_PARENT_DISCIPLINES = Object.keys(
  MODIFIED_PARENT_DISCIPLINES,
);
// The PSEUDO_CHILD_DISCIPLINES array contains all disciplines that are considered sensitive and should be
// treated with caution. These are derived from the MODIFIED_PARENT_DISCIPLINES object and flattened into a single array.
// They can be used to filter out sensitive disciplines from frontend displays and other contexts where caution is required.
export const PSEUDO_CHILD_DISCIPLINES = Object.values(
  MODIFIED_PARENT_DISCIPLINES,
).flat();
