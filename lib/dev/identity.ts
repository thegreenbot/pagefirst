/**
 * The one local user dev-mock signs every route in as (#263). These are not
 * Google credentials: nothing here is sent to Google or stored as a secret.
 */

/** Stable Google-account id stand-in. The same value for the life of the process. */
export const DEV_MOCK_SUB = "dev-mock";

/** Fixed access-token stand-in. Routes that check "is someone signed in" see this. */
export const DEV_MOCK_ACCESS_TOKEN = "dev-mock-access-token";

/** The mock user's only site, stable so a reset can find the same row again. */
export const DEV_MOCK_SITE_ID = "site_dev_mock";

/** Seed Drive folders for the mock site picker (#439). Ids match Drive's folder-id rule. */
export const DEV_MOCK_ROOT_FOLDER_ID = "mockfolder_site01";
export const DEV_MOCK_BLOG_FOLDER_ID = "mockfolder_blog01";
/** Bound Drive folder for `site_pagefirst` in mock, so the marketing seed can run (#355). */
export const DEV_MOCK_MARKETING_FOLDER_ID = "mockfolder_mkt001";
