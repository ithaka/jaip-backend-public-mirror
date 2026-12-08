import { afterEach, expect, test, vi } from "vitest";

vi.mock("../../../utils/aws-s3.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/aws-s3.js")>();
  return {
    ...actual,
    get_s3_object: vi.fn(),
  };
});
import {
  build_test_server,
  db_mock,
  discover_mock,
} from "../../../tests/helpers.js";
import route_settings from "../routes.js";
import {
  ale_response,
  approved_discipline_response,
  approved_item_response,
  approved_journal_response,
  cedar_item_view_response,
  cedar_item_view_without_page_images,
  denied_item_response,
  iid_path,
  mock_image_response,
} from "../../../tests/fixtures/pages/fixtures.js";
import axios, { AxiosError } from "axios";
import { get_s3_object } from "../../../utils/aws-s3.js";
import {
  axios_session_data_with_email,
  valid_admin_subdomain,
  valid_student_subdomain,
} from "../../../tests/fixtures/auth/fixtures.js";
import {
  basic_facility,
  basic_facility_with_restricted_items_subscription,
  basic_reviewer,
} from "../../../tests/fixtures/users/fixtures.js";
import { S3ServiceException } from "@aws-sdk/client-s3";
import { PAGES_ROUTE_PREFIX } from "../../../consts/index.js";
import { status_options } from "../../../database/prisma/client.js";
import { DBEntity } from "../../../types/database.js";

const mocked_get_s3_object = vi.mocked(get_s3_object);

const app = build_test_server([route_settings]);
afterEach(() => {
  vi.resetAllMocks();
});

// NOTE: The tests for the page route and the pdf route are the same, because we're supplying
// a mock response for the s3 bucket anyway, and that and the page number are the only distinctions
const page_route = `${route_settings.options.prefix}${PAGES_ROUTE_PREFIX}${iid_path}/0`;
const pdf_route = `${route_settings.options.prefix}${PAGES_ROUTE_PREFIX}${iid_path}`;
const routes = [page_route, pdf_route];

test.each(
  routes.flatMap((route) =>
    [false, true].flatMap((is_restricted) =>
      [null, ...Object.values(status_options)].map((status) => ({
        route,
        is_restricted,
        status,
      })),
    ),
  ),
)(
  "checks global approval for $route with status=$status and restricted=$is_restricted",
  async ({ route, is_restricted, status }) => {
    const doi = cedar_item_view_response.find((item) => item.doi)?.doi;
    const user = structuredClone(
      basic_facility_with_restricted_items_subscription,
    ) as DBEntity;
    user.entities.groups_entities?.forEach(({ groups }) => {
      if (groups) groups.global_approvals = { is_approved: true };
    });
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(user);
    axios.get = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, data: cedar_item_view_response })
      .mockResolvedValue({ status: 200, data: ale_response });
    db_mock.get_restricted_items.mockResolvedValueOnce([
      is_restricted
        ? [
            {
              id: 1,
              entity_id: 3,
              jstor_item_id: doi!,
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
      status ? { ...approved_item_response, jstor_item_id: doi, status } : null,
      null,
    ]);
    mocked_get_s3_object.mockResolvedValueOnce([
      Buffer.from(mock_image_response.data) as unknown as NodeJS.ReadableStream,
      null,
    ]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: { host: valid_student_subdomain },
    });

    const is_forbidden = is_restricted || status === status_options.Denied;
    expect(res.statusCode).toEqual(is_forbidden ? 403 : 200);
    expect(res.payload).toEqual(is_forbidden ? "" : mock_image_response.data);
    if (!is_forbidden)
      expect(res.headers["content-type"]).toBe(
        route === page_route ? "image/gif" : "application/pdf",
      );
    expect(db_mock.get_restricted_items).toHaveBeenCalledExactlyOnceWith({
      where: {
        jstor_item_id: doi,
        is_restricted: true,
      },
    });
    expect(db_mock.get_item_status).toHaveBeenCalledTimes(
      is_restricted ? 0 : 1,
    );
    expect(db_mock.get_bulk_statuses).not.toHaveBeenCalled();
    expect(mocked_get_s3_object).toHaveBeenCalledTimes(is_forbidden ? 0 : 1);
  },
);

test.each(routes)(
  `requests the %s route without a user or facility`,
  async (route) => {
    const res = await app.inject({
      method: "GET",
      url: route,
    });
    expect(res.statusCode).toEqual(500);
  },
);

test.each(routes)(
  `requests the %s route with a facility and no status`,
  async (route) => {
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(basic_facility);
    axios.get = vi.fn().mockResolvedValueOnce({
      status: 200,
      data: cedar_item_view_response,
    });
    db_mock.get_item_status.mockResolvedValue([null, null]);
    db_mock.get_bulk_statuses.mockResolvedValue([[], null]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: {
        host: valid_student_subdomain,
      },
    });

    expect(res.payload).toStrictEqual("");
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(db_mock.get_item_status).toHaveBeenCalledTimes(1);
    expect(db_mock.get_bulk_statuses).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toEqual(403);
  },
);

test.each(
  routes.flatMap((route) =>
    [200, 206].map((status_code) => ({ route, status_code })),
  ),
)(
  "requests the $route route with a facility and item approval ($status_code)",
  async ({ route, status_code }) => {
    const origin =
      "https://jaip-frontend-f85cd7a0-student.apps.test.cirrostratus.org";
    const content_length = Buffer.byteLength(mock_image_response.data);
    const content_range =
      status_code === 206
        ? `bytes 0-${content_length - 1}/${content_length * 2}`
        : undefined;
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(basic_facility);
    axios.get = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        data: cedar_item_view_response,
      })
      .mockResolvedValue({
        status: 200,
        data: ale_response,
      });
    mocked_get_s3_object.mockResolvedValueOnce([
      Buffer.from(mock_image_response.data) as unknown as NodeJS.ReadableStream,
      null,
      { content_length, content_range, accept_ranges: "bytes" },
    ]);

    db_mock.get_item_status.mockResolvedValueOnce([
      approved_item_response,
      null,
    ]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: {
        host: valid_student_subdomain,
        origin,
        cookie: "uuid=test-session",
        ...(status_code === 206
          ? { range: `bytes=0-${content_length - 1}` }
          : {}),
      },
    });

    expect(res.payload).toStrictEqual(mock_image_response.data);
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(mocked_get_s3_object).toHaveBeenCalledTimes(1);
    expect(mocked_get_s3_object).toHaveBeenCalledWith(
      expect.any(String),
      status_code === 206 ? `bytes=0-${content_length - 1}` : undefined,
    );
    expect(db_mock.get_item_status).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toEqual(status_code);
    expect(res.headers["access-control-allow-origin"]).toBe(origin);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["access-control-expose-headers"]?.split(/,\s*/)).toEqual(
      ["Accept-Ranges", "Content-Length", "Content-Range", "Content-Encoding"],
    );
    expect(res.headers["accept-ranges"]).toBe("bytes");
    expect(res.headers["content-length"]).toBe(String(content_length));
    expect(res.headers["content-range"]).toBe(content_range);
  },
);

test.each(routes)(
  `requests the %s route with a facility and discipline approval`,
  async (route) => {
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(basic_facility);
    axios.get = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        data: cedar_item_view_response,
      })
      .mockResolvedValue({
        status: 200,
        data: ale_response,
      });
    mocked_get_s3_object.mockResolvedValueOnce([
      Buffer.from(mock_image_response.data) as unknown as NodeJS.ReadableStream,
      null,
    ]);

    db_mock.get_item_status.mockResolvedValueOnce([null, null]);
    db_mock.get_bulk_statuses.mockResolvedValueOnce([
      [approved_discipline_response],
      null,
    ]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: {
        host: valid_student_subdomain,
      },
    });

    expect(res.payload).toStrictEqual(mock_image_response.data);
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(mocked_get_s3_object).toHaveBeenCalledTimes(1);
    expect(db_mock.get_item_status).toHaveBeenCalledTimes(1);
    expect(db_mock.get_bulk_statuses).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toEqual(200);
  },
);

test.each(routes)(
  `requests the %s route with a facility and journal approval`,
  async (route) => {
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(basic_facility);
    axios.get = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        data: cedar_item_view_response,
      })
      .mockResolvedValue({
        status: 200,
        data: ale_response,
      });
    mocked_get_s3_object.mockResolvedValueOnce([
      Buffer.from(mock_image_response.data) as unknown as NodeJS.ReadableStream,
      null,
    ]);

    db_mock.get_item_status.mockResolvedValueOnce([null, null]);
    db_mock.get_bulk_statuses.mockResolvedValueOnce([
      [approved_journal_response],
      null,
    ]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: {
        host: valid_student_subdomain,
      },
    });

    expect(res.payload).toStrictEqual(mock_image_response.data);
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(mocked_get_s3_object).toHaveBeenCalledTimes(1);
    expect(db_mock.get_item_status).toHaveBeenCalledTimes(1);
    expect(db_mock.get_bulk_statuses).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toEqual(200);
  },
);

test.each(routes)(
  `requests the %s route with a facility and denied status`,
  async (route) => {
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(basic_facility);
    axios.get = vi.fn().mockResolvedValueOnce({
      status: 200,
      data: cedar_item_view_response,
    });

    db_mock.get_item_status.mockResolvedValueOnce([denied_item_response, null]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: {
        host: valid_student_subdomain,
      },
    });

    expect(res.payload).toStrictEqual("");
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(db_mock.get_item_status).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toEqual(403);
  },
);

test.each(routes)(
  `requests the %s route with an admin and item approval`,
  async (route) => {
    discover_mock.mockResolvedValue(["this text doesn't matter", null]);
    axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
    db_mock.get_first_user.mockResolvedValueOnce(basic_reviewer);
    axios.get = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        data: cedar_item_view_response,
      })
      .mockResolvedValue({
        status: 200,
        data: ale_response,
      });
    mocked_get_s3_object.mockResolvedValueOnce([
      Buffer.from(mock_image_response.data) as unknown as NodeJS.ReadableStream,
      null,
    ]);

    const res = await app.inject({
      method: "GET",
      url: route,
      headers: {
        host: valid_admin_subdomain,
      },
    });

    expect(res.payload).toStrictEqual(mock_image_response.data);
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(mocked_get_s3_object).toHaveBeenCalledTimes(1);
    expect(db_mock.get_item_status).toHaveBeenCalledTimes(0);
    expect(res.statusCode).toEqual(200);
  },
);

test(`requests the ${page_route} route when metadata lacks page images`, async () => {
  discover_mock.mockResolvedValue(["this text doesn't matter", null]);
  axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
  db_mock.get_first_user.mockResolvedValueOnce(basic_reviewer);
  axios.get = vi.fn().mockResolvedValueOnce({
    status: 200,
    data: cedar_item_view_without_page_images,
  });

  const res = await app.inject({
    method: "GET",
    url: page_route,
    headers: {
      host: valid_admin_subdomain,
    },
  });

  expect(res.statusCode).toEqual(500);
  expect(axios.get).toHaveBeenCalledTimes(1);
  expect(db_mock.get_item_status).not.toHaveBeenCalled();
  expect(res.payload).toContain("Page 0 not found");
});

test(`requests the ${page_route} route when metadata is missing`, async () => {
  discover_mock.mockResolvedValue(["this text doesn't matter", null]);
  axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
  db_mock.get_first_user.mockResolvedValueOnce(basic_reviewer);
  const axios_error = new AxiosError("not found", AxiosError.ERR_BAD_REQUEST);
  (axios_error as AxiosError & { status?: number }).status = 404;
  axios.get = vi.fn().mockRejectedValueOnce(axios_error);

  const res = await app.inject({
    method: "GET",
    url: page_route,
    headers: {
      host: valid_admin_subdomain,
    },
  });

  expect(res.statusCode).toEqual(404);
  expect(res.payload).toStrictEqual("Metadata not found");
  expect(mocked_get_s3_object).not.toHaveBeenCalled();
});

test(`requests the ${page_route} route when the page is missing in S3`, async () => {
  discover_mock.mockResolvedValue(["this text doesn't matter", null]);
  axios.post = vi.fn().mockResolvedValue(axios_session_data_with_email);
  db_mock.get_first_user.mockResolvedValueOnce(basic_reviewer);
  axios.get = vi
    .fn()
    .mockResolvedValueOnce({
      status: 200,
      data: cedar_item_view_response,
    })
    .mockResolvedValueOnce({
      status: 200,
      data: ale_response,
    });

  const s3_error = new S3ServiceException({
    name: "NoSuchKey",
    message: "not found",
    $fault: "client",
    $metadata: { httpStatusCode: 404 },
  });

  mocked_get_s3_object.mockResolvedValueOnce([null, s3_error]);

  const res = await app.inject({
    method: "GET",
    url: page_route,
    headers: {
      host: valid_admin_subdomain,
    },
  });

  expect(res.statusCode).toEqual(404);
  expect(res.payload).toStrictEqual("Item not found");
  expect(axios.get).toHaveBeenCalledTimes(1);
  expect(mocked_get_s3_object).toHaveBeenCalledTimes(1);
});
