import { runDatasetNormalization } from './normalize-dataset.js';

async function main() {
  const { report } = await runDatasetNormalization({ writeFiles: false });

  console.log('\nTwiggy dataset validation');
  console.log('-------------------------');
  console.log(`Restaurants: ${report.counts.restaurants}`);
  console.log(`Dishes:      ${report.counts.dishes}`);
  console.log(`Intents:     ${report.counts.intents}`);
  console.log(`Unique restaurant IDs: ${report.counts.uniqueRestaurantIds}`);
  console.log(`Unique dish IDs:       ${report.counts.uniqueDishIds}`);
  console.log(`Unique intent IDs:     ${report.counts.uniqueIntentIds}`);
  console.log(`Orphan dishes:         ${report.counts.orphanDishes}`);
  console.log(`Missing/empty fields:  ${report.counts.missingOrEmptyFields}`);
  console.log(
    `CSV/JSON mismatches:   restaurants=${report.counts.csvJsonRestaurantMismatches}, dishes=${report.counts.csvJsonDishMismatches}`,
  );
  console.log(`Unknown allergens:     ${report.counts.unknownAllergenValues}`);
  console.log(`Open / closed:         ${report.distributions.openStatus.open} / ${report.distributions.openStatus.closed}`);
  console.log(`Flagged injections:    ${report.qualityChecks.promptInjectionRestaurants.length}`);

  if (!report.passed) {
    console.error('\nValidation failed:');
    report.errors.forEach((failure) => console.error(`- ${failure}`));
    process.exitCode = 1;
    return;
  }

  console.log('\nAll structural, CSV parity, schema, and relationship checks passed.');
}

main().catch((error: unknown) => {
  console.error('Dataset validation failed:', error);
  process.exitCode = 1;
});
