import { Status } from "../../types/database.js";
import { FastifyInstance, FastifyRequest } from "fastify";
import axios, { AxiosResponse } from "axios";
import {
  Search3Document,
  Search3Request,
  Snippet,
} from "../../types/search.js";
import { ensure_error } from "../../utils/index.js";
import { SEARCH3, SEARCH_SNIPPET_SERVICE } from "../../consts/index.js";
import { PSEUDO_DISCIPLINE_CODES } from "../../consts/disciplines/index.js";
import { JAIPDatabase } from "../../database/index.js";
import {
  globally_restricted_items,
  jstor_types,
  status_options,
} from "../../database/prisma/client.js";
import { validate as is_uuid } from "uuid";
import {
  MODIFIED_PARENT_DISCIPLINES,
  PSEUDO_CHILD_TO_PARENT_DISCIPLINES,
  PSEUDO_PARENT_DISCIPLINES,
} from "../../consts/disciplines/index.js";

// Detects whether query_string is a URL of the form `/pdf/:iid` with the same
// origin as request_origin. Otherwise returns null.
export const extract_iid_from_url = (
  query_string: string,
  request_origin: string,
): string | null => {
  let url: URL;
  // First check to see if the string is a url, and if not, return null.
  // This will catch any invalid urls or query strings that are not urls.
  try {
    url = new URL(query_string);
  } catch {
    return null;
  }

  // Check that the origin of the URL matches the origin of the request.
  // If it doesn't, return null. This will catch any URLs that are not
  // same-origin, in case someone is just searching for a URL.
  if (url.origin !== request_origin) {
    return null;
  }

  // Expecting a pathname of exactly `/pdf/:iid` (ignoring any trailing slash).
  const segments = url.pathname.replace(/\/+$/, "").split("/");
  if (segments.length !== 3 || segments[1] !== "pdf") {
    return null;
  }

  // Validate that the iid is in fact a uuid, and if so return it. Otherwise return null.
  const iid = segments[2];
  return is_uuid(iid) ? iid : null;
};

const status_select = {
  jstor_item_id: true,
  jstor_item_type: true,
  status: true,
  created_at: true,
  entities: {
    select: {
      id: true,
      name: true,
    },
  },
  groups: {
    select: {
      id: true,
      name: true,
    },
  },
  status_details: {
    select: {
      type: true,
      detail: true,
    },
  },
};

export const key_statuses = (
  statuses: Status[],
): { [key: string]: Status[] } => {
  // Iterating through the statuses here and keying them to the doi means that we only have to
  // check the ones that match the doi when we're iterating through the documents.
  const keyed_statuses = {} as { [key: string]: Status[] };
  for (const status of statuses) {
    if (status.jstor_item_id) {
      if (!keyed_statuses[status.jstor_item_id]) {
        keyed_statuses[status.jstor_item_id] = [];
      }
      keyed_statuses[status.jstor_item_id].push(status);
    }
  }
  return keyed_statuses;
};

export const format_status_details = (
  status: Status,
): { comments: string; reason: string } => {
  const comments = status.status_details?.find(
    (detail) => detail.type === "comments",
  )?.detail;
  const reason = status.status_details?.find(
    (detail) => detail.type === "reason",
  )?.detail;
  const statusDetails = {
    comments: comments || "",
    reason: reason || "",
  };
  return statusDetails;
};
export const filter_facility_statuses = (statuses: Status[]) => {
  // Filter out the entity details for all statuses and status details for pending statuses
  // and return the rest of the statuses.
  return statuses.map((status) => {
    const { status_details, ...rest } = status;
    if (status.status === status_options.Pending) {
      return {
        ...rest,
        status_details: [],
        entities: null,
      };
    }
    return {
      ...rest,
      status_details,
      entities: null,
    };
  });
};

export const filter_user_statuses = (statuses: Status[], groups: number[]) => {
  // Filter out the entity details for all statuses and status details for pending statuses
  // and return the rest of the statuses.
  return statuses
    .map((status) => {
      const { status_details, ...rest } = status;
      if (status.status === status_options.Pending) {
        return {
          ...rest,
          status_details: groups.includes(status.groups?.id || 0)
            ? status_details
            : [],
          entities: groups.includes(status.groups?.id || 0)
            ? status.entities
            : null,
        };
      }
      return {
        ...rest,
        status_details,
        entities: null,
      };
    })
    .filter((status) => {
      return (
        status.status !== status_options.Pending ||
        groups.includes(status.groups?.id || 0)
      );
    });
};

export const get_facility_statuses = async (
  db: JAIPDatabase,
  dois: string[],
  groups: number[],
): Promise<[{ [key: string]: Status[] }, Error | null]> => {
  try {
    const [results, error] = await db.get_statuses(
      {
        where: {
          jstor_item_id: {
            in: dois,
          },
          group_id: {
            in: groups,
          },
        },
        orderBy: {
          id: "desc",
        },
        distinct: ["jstor_item_id", "group_id"],
        select: status_select,
      },
      dois,
    );
    if (error) {
      throw error;
    }

    return [key_statuses(filter_facility_statuses(results)), null];
  } catch (err) {
    const error = ensure_error(err);
    return [{}, error];
  }
};

export const get_user_statuses = async (
  db: JAIPDatabase,
  dois: string[],
  groups: number[],
): Promise<[{ [key: string]: Status[] }, Error | null]> => {
  try {
    const [results, error] = await db.get_statuses(
      {
        where: {
          jstor_item_id: {
            in: dois,
          },
        },
        orderBy: {
          id: "desc",
        },
        select: status_select,
      },
      dois,
    );
    if (error) {
      throw error;
    }
    return [key_statuses(filter_user_statuses(results, groups)), null];
  } catch (err) {
    const error = ensure_error(err);
    return [{}, error];
  }
};

export const get_block_list_items = async (
  db: JAIPDatabase,
  dois: string[],
): Promise<[{ [key: string]: globally_restricted_items }, Error | null]> => {
  try {
    const [results, error] = await db.get_restricted_items({
      where: {
        jstor_item_id: {
          in: dois,
        },
        is_restricted: true,
      },
      select: {
        jstor_item_id: true,
        reason: true,
        created_at: true,
      },
    });
    if (error) {
      throw error;
    }
    // Returning the results as a keyed object where the key is the doi
    // will easier to associate with the search results.
    const blocked_items = results.reduce(
      (acc, item) => {
        acc[item.jstor_item_id] = item;
        return acc;
      },
      {} as { [key: string]: globally_restricted_items },
    );
    return [blocked_items, null];
  } catch (err) {
    const error = ensure_error(err);
    return [{}, error];
  }
};
export const get_bulk_statuses = async (
  db: JAIPDatabase,
  arr: string[],
  groups: number[],
): Promise<[Status[], Error | null]> => {
  try {
    // Include parent approvals for both search results and document authorization.
    const parent_disc_codes = arr.flatMap((id) => {
      const parent = PSEUDO_CHILD_TO_PARENT_DISCIPLINES[id];
      return parent ? [parent] : [];
    });
    const [results, error] = await db.get_bulk_statuses({
      where: {
        jstor_item_type: {
          in: [jstor_types.discipline, jstor_types.headid],
        },
        jstor_item_id: {
          in: [...new Set([...arr, ...parent_disc_codes])],
        },
        group_id: {
          in: groups,
        },
      },
      distinct: ["jstor_item_id", "group_id"],
      orderBy: {
        created_at: "desc",
      },
      // There are no status details on a bulk approval, so we can use the facility select here.
      select: status_select,
    });
    if (error) {
      throw error;
    }
    return [results, null];
  } catch (err) {
    const error = ensure_error(err);
    return [[], error];
  }
};
export const get_snippets = async (
  fastify: FastifyInstance,
  ids: string[],
  query: string,
  uuid: string,
): Promise<[{ [key: string]: Snippet[] }, Error | null]> => {
  try {
    // If there is no query string, we don't need (and can't get) snippets.
    if (!query) {
      return [{}, null];
    }

    fastify.log.info(`Getting snippets for ids: ${ids}`);

    const [host, search_error] = await fastify.discover(
      SEARCH_SNIPPET_SERVICE.name,
    );
    if (search_error) {
      throw search_error;
    }

    const snippet_request = {
      allIds: ids.map((id) => ({
        idType: "id",
        idString: id,
      })),
      query: `(${query})`,
    };

    const url = host + SEARCH_SNIPPET_SERVICE.path;

    fastify.log.info(`Getting snippets from ${url}`);
    const search_result = await axios({
      url,
      method: "POST",
      data: snippet_request,
      headers: {
        Cookie: `UUID=${uuid}`,
      },
    });

    const snippets: { [key: string]: Snippet[] } = {};
    for (const result of search_result.data.results) {
      snippets[result.id] = result.snippets;
    }

    return [snippets, null];
  } catch (err) {
    const error = ensure_error(err);
    return [{}, error];
  }
};

export const get_tokens = async (
  db: JAIPDatabase,
  request: FastifyRequest,
): Promise<[string[], Error | null]> => {
  const tokens: string[] = [];
  try {
    request.log.info(
      `User is authenticated admin: ${request.is_authenticated_admin}`,
    );
    if (request.is_authenticated_admin) {
      request.log.info(`Getting all tokens for admin user`);
      const [tokens, error] = await db.get_all_tokens();
      if (error) {
        throw error;
      }
      return [tokens, null];
    } else {
      request.log.info(`Using tokens from session`);
      for (const license of request.session.licenses) {
        tokens.push(license.entitlement.id);
      }
    }
  } catch (err) {
    const error = ensure_error(err);
    return [[], error];
  }

  return [tokens, null];
};

export const do_search3 = async (
  host: string,
  search3_request: Search3Request,
  uuid: string,
): Promise<[AxiosResponse | null, Error | null]> => {
  try {
    const url = host + SEARCH3.path;
    const search_result = await axios.post(url, search3_request, {
      headers: {
        Cookie: `UUID=${uuid}`,
      },
    });
    if (search_result.status !== 200) {
      throw new Error("Search request failed: Status code not 200");
    }
    return [search_result, null];
  } catch (err) {
    const error = ensure_error(err);
    return [null, error];
  }
};

export const get_status_keys = (search_result: AxiosResponse) => {
  // These are the basic search results and the total that will be returned at the end of the
  // handler
  const docs: Search3Document[] = search_result?.data.results || [];
  const total: number = search_result?.data.total || 0;

  // These will be used to fill out the statuses and snippets of each document
  const dois: string[] = [];
  const disc_codes: string[] = [];
  const headids: string[] = [];
  const ids: string[] = [];

  docs.forEach((doc: Search3Document) => {
    // For most purposes, we use the doi, but the search-snippet-service uses the id,
    // so we need to grab that here.
    ids.push(doc.id);
    dois.push(doc.doi);

    if (
      doc.additional_fields.cty &&
      PSEUDO_DISCIPLINE_CODES.includes(doc.additional_fields.cty)
    ) {
      if (!doc.additional_fields.disc_str) {
        doc.additional_fields.disc_str = [];
      }
      doc.additional_fields.disc_str.push(doc.additional_fields.cty);
    }

    if (Array.isArray(doc.additional_fields.disc_str)) {
      doc.additional_fields.disc_str.forEach((disc: string) => {
        if (!disc_codes.includes(disc)) {
          disc_codes.push(disc);
        }
      });
    } else if (doc.additional_fields.disc_str) {
      disc_codes.push(doc.additional_fields.disc_str);
    }

    if (Array.isArray(doc.additional_fields.headid)) {
      doc.additional_fields.headid.forEach((headid: string) => {
        if (!headids.includes(headid)) {
          headids.push(headid);
        }
      });
    } else if (doc.additional_fields.headid) {
      headids.push(doc.additional_fields.headid);
    }
  });

  const disc_and_journal_ids = [...disc_codes, ...headids];

  return { docs, dois, disc_and_journal_ids, ids, total };
};

/**
 * The discipline filter comes as a string in the format `disciplines:"discipline1"` or `disciplines:("discipline1" OR "discipline2")`.
 * This function helps locate the discipline filter within the array of filters.
 *
 * @param filters The array of filter strings to search within.
 * @returns The index of the discipline filter in the filters array, or -1 if not found.
 */
export const get_discipline_filter_index = (filters: string[]) => {
  return filters.findIndex((filter) => filter.startsWith("disciplines:"));
};

/**
 * Converts a discipline filter string into an array of discipline strings.
 *
 * @param filter The discipline filter string.
 * @returns An array of discipline strings extracted from the filter.
 */
export const get_discipline_filter_array = (filter: string) => {
  // Remove the prefix and surrounding parentheses if present, then match all quoted disciplines.
  return Array.from(
    filter.slice("disciplines:".length).matchAll(/"([^"]+)"/g),
    (match) => match[1],
  );
};

/**
 * Retrieves the discipline filter as an array of discipline strings, or an empty array if not present.
 *
 * @param filters The array of filter strings.
 * @param index The index of the discipline filter in the filters array.
 * @returns An array of discipline strings extracted from the filter at the given index, or an empty array if not found.
 */
export const get_discipline_filter = (filters: string[], index: number) => {
  return index > -1 ? get_discipline_filter_array(filters[index]) : [];
};

/**
 * Modifies the discipline filters within the array of filter strings.
 * It expands any pseudo parent to include their hidden child disciplines.
 *
 * @param filters The array of filter strings to modify.
 * @returns The modified array of filter strings with updated discipline filters.
 */
export const modify_filters = (filters: string[]) => {
  const index = get_discipline_filter_index(filters);
  const filtered_disciplines = get_discipline_filter(filters, index);

  filtered_disciplines
    .filter(
      (discipline): discipline is keyof typeof MODIFIED_PARENT_DISCIPLINES =>
        PSEUDO_PARENT_DISCIPLINES.includes(discipline),
    )
    .forEach((discipline) => {
      filtered_disciplines.push(...MODIFIED_PARENT_DISCIPLINES[discipline]);
    });

  if (index > -1) {
    filters[index] =
      filtered_disciplines.length > 1
        ? `disciplines:(${filtered_disciplines.map((disc) => `"${disc}"`).join(" OR ")})`
        : `disciplines:"${filtered_disciplines[0]}"`;
  }
  return filters;
};
