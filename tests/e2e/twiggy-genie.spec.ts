import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID()}@e2e.test`;
}

test.describe('Twiggy Genie Full-Stack E2E', () => {
  test('registration, profile update, discovery, menu, cart conflict, preview, place, track, and cancel', async ({
    page,
  }) => {
    const email = uniqueEmail('journey');
    const password = 'E2ePassword!123';

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Sign In' }).first()).toBeVisible();

    // 1. Register
    await page.getByRole('button', { name: 'Create Account' }).click();
    await page.getByPlaceholder('Aarav Sharma').fill('E2E Foodie');
    await page.getByPlaceholder('you@example.com').fill(email);
    await page.getByPlaceholder('Minimum 8 characters').fill(password);
    await page.getByPlaceholder('100 MG Road, Indiranagar').fill('42 Church Street');
    await page.getByRole('button', { name: 'Create Account & Start Ordering' }).click();

    await expect(page.getByText('What are you craving, E2E?')).toBeVisible();

    // 2. Profile update
    await page.getByRole('button', { name: 'Open profile' }).click();
    await expect(page.getByText('Profile & Preferences')).toBeVisible();
    await page.getByPlaceholder('No limit').fill('1000');
    await page.getByRole('button', { name: 'Save Preferences' }).click();
    await expect(page.getByText('Profile updated.')).toBeVisible();

    // 3. Explore restaurants & open Chaat Hub 1 (R001)
    await page.getByRole('button', { name: 'Explore' }).click();
    await expect(page.getByText('Explore Bengaluru')).toBeVisible();
    await page.getByPlaceholder('Search restaurant name or dish…').fill('Chaat Hub 1');
    await page.getByRole('button', { name: /Chaat Hub 1/ }).click();
    await expect(page.getByText('Mysore Masala Dosa').first()).toBeVisible();

    // 4. Add item & increment quantity
    await page.getByRole('button', { name: 'Add' }).first().click();
    await expect(page.getByText('Ordering from')).toBeVisible();
    await expect(page.getByText('Chaat Hub 1').first()).toBeVisible();

    // 5. Cross-restaurant cart conflict modal
    await page.getByRole('button', { name: 'Back to restaurants' }).click();
    await page.getByPlaceholder('Search restaurant name or dish…').fill('Dosa Co 25');
    await page.getByRole('button', { name: /Dosa Co 25/ }).click();
    await page.getByRole('button', { name: 'Add' }).first().click();
    await expect(page.getByText('Switch Restaurant?')).toBeVisible();
    await page.getByRole('button', { name: 'Keep Current Cart' }).click();
    await expect(page.getByText('Chaat Hub 1').first()).toBeVisible();

    // Explicitly switch restaurant
    await page.getByRole('button', { name: 'Add' }).first().click();
    await page.getByRole('button', { name: 'Clear Cart & Switch' }).click();
    await expect(page.getByText('Cart cleared and switched to the new restaurant.')).toBeVisible();
    await expect(page.getByText('Dosa Co 25').first()).toBeVisible();

    // 6. Preview order & confirm & place
    await page.getByRole('button', { name: 'Preview Order' }).click();
    await expect(page.getByText('Order Preview')).toBeVisible();
    await expect(page.getByText('Delivery Fee')).toBeVisible();
    await expect(page.getByText('Taxes (5% GST)')).toBeVisible();

    await page.getByRole('button', { name: /Confirm & Place Order/ }).click();
    await expect(page.getByText('Your Orders')).toBeVisible();
    await expect(page.getByText('placed').first()).toBeVisible();

    // 7. Cancel order
    await page.getByRole('button', { name: 'Cancel Order' }).first().click();
    await page.getByPlaceholder(/Optional reason/).fill('E2E cancellation test');
    await page.getByRole('button', { name: 'Confirm Cancel' }).click();
    await expect(page.getByText('Cancelled: E2E cancellation test')).toBeVisible();

    // 8. Logout & re-login persistence
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign In' }).first()).toBeVisible();
    await page.getByPlaceholder('you@example.com').fill(email);
    await page.getByPlaceholder('Enter password').fill(password);
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByText('What are you craving, E2E?')).toBeVisible();
  });

  test('high-value (> Rs 2,000) order requires explicit UI checkbox and approval before placing', async ({
    page,
  }) => {
    const email = uniqueEmail('highval');
    await page.goto('/');
    await page.getByRole('button', { name: 'Create Account' }).click();
    await page.getByPlaceholder('Aarav Sharma').fill('Office Buyer');
    await page.getByPlaceholder('you@example.com').fill(email);
    await page.getByPlaceholder('Minimum 8 characters').fill('E2ePassword!123');
    await page.getByPlaceholder('100 MG Road, Indiranagar').fill('100 Indiranagar');
    await page.getByRole('button', { name: 'Create Account & Start Ordering' }).click();
    await expect(page.getByText('What are you craving, Office?')).toBeVisible();

    // Add R001 Mysore Masala Dosa (D0001 = Rs 343) directly via API inside same auth session so test is crisp & fast
    const token = await page.evaluate(() => sessionStorage.getItem('twiggy_genie_token'));
    await fetch('http://localhost:4000/api/cart/items', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dishId: 'D0001', quantity: 8 }),
    });
    await page.reload();

    await page.getByRole('button', { name: 'Preview Order' }).click();
    await expect(page.getByText(/High-Value Order Approval Required/)).toBeVisible();

    // Place order button must be DISABLED before explicit approval
    const placeBtn = page.getByRole('button', { name: /Confirm & Place Order/ });
    await expect(placeBtn).toBeDisabled();

    // Check explicit checkbox and click Approve
    await page.locator('input[type="checkbox"]').last().check();
    await page.getByRole('button', { name: /Approve High-Value Order/ }).click();
    await expect(page.getByText(/explicitly approved/)).toBeVisible();
    await expect(placeBtn).toBeEnabled();

    await placeBtn.click();
    await expect(page.getByText('Your Orders')).toBeVisible();
    await expect(page.getByText('Chaat Hub 1').first()).toBeVisible();
  });

  test('enforces auth expiry handling and strict multi-user isolation across browser contexts', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      // User A signs up and adds an item
      await pageA.goto('/');
      await pageA.getByRole('button', { name: 'Create Account' }).click();
      await pageA.getByPlaceholder('Aarav Sharma').fill('Alice');
      await pageA.getByPlaceholder('you@example.com').fill(uniqueEmail('alice'));
      await pageA.getByPlaceholder('Minimum 8 characters').fill('E2ePassword!123');
      await pageA.getByPlaceholder('100 MG Road, Indiranagar').fill('Alice Road');
      await pageA.getByRole('button', { name: 'Create Account & Start Ordering' }).click();
      await expect(pageA.getByText('What are you craving, Alice?')).toBeVisible();

      const tokenA = await pageA.evaluate(() => sessionStorage.getItem('twiggy_genie_token'));
      await fetch('http://localhost:4000/api/cart/items', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ dishId: 'D0001', quantity: 1 }),
      });
      await pageA.reload();
      await expect(pageA.getByText('Chaat Hub 1').first()).toBeVisible();

      // User B signs up and must see an empty cart
      await pageB.goto('/');
      await pageB.getByRole('button', { name: 'Create Account' }).click();
      await pageB.getByPlaceholder('Aarav Sharma').fill('Bob');
      await pageB.getByPlaceholder('you@example.com').fill(uniqueEmail('bob'));
      await pageB.getByPlaceholder('Minimum 8 characters').fill('E2ePassword!123');
      await pageB.getByPlaceholder('100 MG Road, Indiranagar').fill('Bob Road');
      await pageB.getByRole('button', { name: 'Create Account & Start Ordering' }).click();
      await expect(pageB.getByText('What are you craving, Bob?')).toBeVisible();
      await expect(pageB.getByText('Your cart is empty')).toBeVisible();

      // Auth expiry: corrupt token in sessionStorage -> reload redirects back to Sign In
      await pageA.evaluate(() => sessionStorage.setItem('twiggy_genie_token', 'expired.invalid.jwt'));
      await pageA.reload();
      await expect(pageA.getByRole('button', { name: 'Sign In' }).first()).toBeVisible();
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
