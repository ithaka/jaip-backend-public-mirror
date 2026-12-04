import { Readable } from "node:stream";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("../../../utils/aws-s3.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/aws-s3.js")>();
  return {
    ...actual,
    get_s3_object: vi.fn(),
  };
});

import axios from "axios";
import {
  build_test_server,
  db_mock,
  discover_mock,
} from "../../../tests/helpers.js";
import {
  axios_session_data_with_email,
  valid_student_subdomain,
} from "../../../tests/fixtures/auth/fixtures.js";
import {
  ale_response,
  approved_discipline_response,
  cedar_item_view_response,
  denied_item_response,
  iid_path,
  metadata_response_allowed,
  metadata_response_forbidden,
  mock_image_response,
} from "../../../tests/fixtures/pages/fixtures.js";
import { basic_facility_with_restricted_items_subscription } from "../../../tests/fixtures/users/fixtures.js";
import {
  METADATA_ROUTE_PREFIX,
  PAGES_ROUTE_PREFIX,
} from "../../../consts/index.js";
import { PSEUDO_CHILD_TO_PARENT_DISCIPLINES } from "../../../consts/disciplines/index.js";
import { status_options } from "../../../database/prisma/client.js";
import { get_s3_object } from "../../../utils/aws-s3.js";
import route_settings from "../routes.js";

const app = build_test_server([route_settings]);
const mocked_get_s3_object = vi.mocked(get_s3_object);
const metadata_route = `${route_settings.options.prefix}${METADATA_ROUTE_PREFIX}${iid_path}`;
const routes = [
  `${route_settings.options.prefix}${PAGES_ROUTE_PREFIX}${iid_path}`,
  `${route_settings.options.prefix}${PAGES_ROUTE_PREFIX}${iid_path}/0`,
  metadata_route,
];
const scenarios = [
  {
    scenario: "approved",
    status: status_options.Approved,
    is_denied: false,
    is_restricted: false,
  },
  {
    scenario: "revoked",
    status: status_options.Incomplete,
    is_denied: false,
    is_restricted: false,
  },
  {
    scenario: "individually denied",
    status: status_options.Approved,
    is_denied: true,
    is_restricted: false,
  },
  {
    scenario: "restricted",
    status: status_options.Approved,
    is_denied: false,
    is_restricted: true,
  },
];

afterEach(() => {
  vi.resetAllMocks();
});

test.each(
  routes.flatMap((route) =>
    Object.entries(PSEUDO_CHILD_TO_PARENT_DISCIPLINES).flatMap(
      ([discipline, parent]) =>
        scenarios.map((scenario) => ({
          route,
          discipline,
          parent,
          ...scenario,
        })),
    ),
  ),
)(
  "checks $scenario parent approval for $discipline at $route",
  async ({ route, discipline, parent, status, is_denied, is_restricted }) => {
    const user = structuredClone(
      basic_facility_with_restricted_items_subscription,
    );
    const group_id = user.entities.groups_entities[0].groups.id;
    const metadata = cedar_item_view_response.map((item) => ({
      ...item,
      disc_code: [discipline],
      disciplines: { [discipline]: discipline },
    }));
    const doi = metadata[0].doi;
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(user);
    axios.get = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, data: metadata })
      .mockResolvedValue({ status: 200, data: ale_response });
    db_mock.get_restricted_items.mockResolvedValueOnce([
      is_restricted
        ? [
            {
              id: 1,
              entity_id: 3,
              jstor_item_id: doi,
              reason: "Restricted item",
              is_restricted: true,
              created_at: new Date(),
              updated_at: new Date(),
            },
          ]
        : [],
      null,
    ]);
    db_mock.get_item_status.mockResolvedValueOnce([
      is_denied ? { ...denied_item_response, jstor_item_id: doi } : null,
      null,
    ]);
    db_mock.get_bulk_statuses.mockImplementationOnce(
      async (args: { where: { jstor_item_id: { in: string[] } } }) => [
        args.where.jstor_item_id.in.includes(parent)
          ? [{ ...approved_discipline_response, jstor_item_id: parent, status }]
          : [],
        null,
      ],
    );
    mocked_get_s3_object.mockResolvedValueOnce([
      Readable.from([mock_image_response.data]),
      null,
    ]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: { host: valid_student_subdomain },
    });

    const is_forbidden =
      is_restricted || is_denied || status !== status_options.Approved;
    expect(res.statusCode).toEqual(is_forbidden ? 403 : 200);
    if (route === metadata_route) {
      expect(res.json()).toStrictEqual(
        is_forbidden ? metadata_response_forbidden : metadata_response_allowed,
      );
    } else {
      expect(res.payload).toStrictEqual(
        is_forbidden ? "" : mock_image_response.data,
      );
    }
    expect(mocked_get_s3_object).toHaveBeenCalledTimes(
      route === metadata_route || is_forbidden ? 0 : 1,
    );
    if (is_restricted || is_denied) {
      expect(db_mock.get_bulk_statuses).not.toHaveBeenCalled();
    } else {
      expect(db_mock.get_bulk_statuses).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          where: expect.objectContaining({
            jstor_item_id: {
              in: expect.arrayContaining([discipline, parent]),
            },
            group_id: { in: [group_id] },
          }),
        }),
      );
    }
  },
);
