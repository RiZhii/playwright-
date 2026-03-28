

const { test, expect } = require('@playwright/test');
const { loadPlan }     = require('../runner');
const fs               = require('fs');
const path             = require('path');
const glob             = require('fs');


function findRecordings() {

  if (process.env.PLAN) {
    if (!fs.existsSync(process.env.PLAN)) {
      throw new Error(`PLAN file not found: ${process.env.PLAN}`);
    }
    return [process.env.PLAN];
  }

  const dir = path.join(process.cwd(), 'recordings');
  if (!fs.existsSync(dir)) {
    console.warn('  No recordings/ folder found. Create it and drop your JSON files in.');
    return [];
  }

  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => path.join(dir, f))
    .sort();
}

async function smartLocator(page, selectors, timeout = 8000) {
  const sels = (Array.isArray(selectors) ? selectors : [selectors])
    .filter(s => s && !['div','button','input','span','a','section'].includes(s));

  const candidates = sels.length ? sels : (Array.isArray(selectors) ? selectors.slice(0,3) : [selectors]);

  for (const sel of candidates) {
    try {
      const loc = sel.startsWith('text=')
        ? page.getByText(sel.slice(5), { exact: false })
        : page.locator(sel).first();

      await loc.waitFor({ state: 'attached', timeout: Math.min(timeout, 3000) });
      return loc;
    } catch (_) {}
  }

  return page.locator(candidates[0] || selectors[0]).first();
}

const recordings = findRecordings();

if (recordings.length === 0) {
  test('No recordings found', async () => {
    console.log('Drop JSON recordings into the recordings/ folder and re-run.');
  });
}

for (const recordingPath of recordings) {
  const plan     = loadPlan(recordingPath);
  const planName = path.basename(recordingPath, '.json');

  test.describe(`Recording: ${planName}`, () => {

    test(`Execute ${plan.steps.length} recorded steps`, async ({ page }) => {

      for (let i = 0; i < plan.steps.length; i++) {
        const step     = plan.steps[i];
        const stepType = step.step_type || step.type;
        const stepId   = step.step_id  || step.id || `step_${i+1}`;
        const action   = step.action   || step;
        const assertion = step.assertion || step;

        await test.step(`${stepId} [${stepType}]`, async () => {

          switch (stepType) {

            /* ── NAVIGATE ── */
            case 'navigate': {
              const url = action.url || step.url;
              await page.goto(url, { waitUntil: 'domcontentloaded' });
              await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
              break;
            }

            /* ── CLICK ── */
            case 'click': {
              const sels = action.selectors || step.selectors || [];
              const loc  = await smartLocator(page, sels);
              await loc.scrollIntoViewIfNeeded();
              await loc.click();
              await page.waitForTimeout(300);
              break;
            }

            /* ── FILL ── */
            case 'fill': {
              const sels  = action.selectors || step.selectors || [];
              const value = action.value     || step.value || '';
              const loc   = await smartLocator(page, sels);
              await loc.scrollIntoViewIfNeeded();
              await loc.click();
              await loc.fill(value);
              break;
            }

            /* ── ASSERT ── */
            case 'assert': {
              const assertType = assertion.assert_type || assertion.type || step.assert_type || '';
              const sels       = assertion.selectors   || step.selectors || [];
              const expected   = assertion.expected    || assertion.captured_text || step.expected || '';

              /* URL assertions */
              if (assertType === 'url_contains') {
                await expect(page).toHaveURL(new RegExp(escapeRegex(expected)));
                break;
              }
              if (assertType === 'url_equals') {
                await expect(page).toHaveURL(expected);
                break;
              }

              /* Element assertions */
              const loc = await smartLocator(page, sels, 8000);

              switch (assertType) {
                case 'element_visible':
                  await expect(loc).toBeVisible({ timeout: 8000 });
                  break;

                case 'element_absent':
                  await expect(loc).toBeHidden({ timeout: 8000 });
                  break;

                case 'text_contains':
                  if (!expected) break;
                  try {
                    await expect(loc).toContainText(expected, { timeout: 6000 });
                  } catch (_) {
                    /* Fall back to page-level text search */
                    await expect(page.locator(`text=${expected}`).first())
                      .toBeVisible({ timeout: 4000 });
                  }
                  break;

                case 'text_equals':
                  if (!expected) break;
                  await expect(loc).toHaveText(
                    new RegExp(escapeRegex(expected.replace(/\s+/g,' ').trim()))
                  );
                  break;

                case 'input_value':
                  await expect(loc).toHaveValue(expected);
                  break;

                case 'input_empty':
                  await expect(loc).toHaveValue('');
                  break;

                case 'element_disabled':
                  await expect(loc).toBeDisabled({ timeout: 6000 });
                  break;

                case 'element_enabled':
                  await expect(loc).toBeEnabled({ timeout: 6000 });
                  break;

                default:
                  console.warn(`    Unknown assert type: ${assertType} — skipped`);
              }
              break;
            }

            default:
              console.warn(`    Unknown step type: ${stepType} — skipped`);
          }
        });
      }
    });
  });
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}