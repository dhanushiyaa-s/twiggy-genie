-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "DietType" AS ENUM ('veg', 'jain', 'eggetarian', 'nonveg');

-- CreateEnum
CREATE TYPE "VegType" AS ENUM ('veg', 'egg', 'nonveg');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('placed', 'accepted', 'preparing', 'out_for_delivery', 'delivered', 'cancelled');

-- CreateEnum
CREATE TYPE "HighValueAckMethod" AS ENUM ('user_ui', 'second_turn_challenge');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT,
    "password_hash" TEXT,
    "name" TEXT,
    "address" TEXT,
    "city" TEXT NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "diet" "DietType" NOT NULL DEFAULT 'veg',
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "default_budget" INTEGER,
    "is_eval_user" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "restaurants" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "cuisine" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,
    "open_hours" TEXT NOT NULL,
    "open_start_minutes" INTEGER NOT NULL,
    "open_end_minutes" INTEGER NOT NULL,
    "spans_midnight" BOOLEAN NOT NULL DEFAULT false,
    "is_open" BOOLEAN NOT NULL,
    "price_band" INTEGER NOT NULL,
    "has_prompt_injection_flag" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dishes" (
    "id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "veg_type" "VegType" NOT NULL,
    "jain_friendly" BOOLEAN NOT NULL DEFAULT false,
    "spice_level" INTEGER NOT NULL,
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "raw_allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "price" INTEGER NOT NULL,
    "prep_minutes" INTEGER NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dishes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "restaurant_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart_items" (
    "id" TEXT NOT NULL,
    "cart_id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "dish_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_confirmations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "cart_snapshot_hash" TEXT NOT NULL,
    "snapshot_json" JSONB NOT NULL,
    "subtotal" INTEGER NOT NULL,
    "delivery_fee" INTEGER NOT NULL,
    "taxes" INTEGER NOT NULL,
    "total_amount" INTEGER NOT NULL,
    "budget_limit" INTEGER,
    "within_budget" BOOLEAN NOT NULL,
    "requires_high_value_confirmation" BOOLEAN NOT NULL DEFAULT false,
    "high_value_challenge_token_hash" TEXT,
    "high_value_challenge_consumed_at" TIMESTAMP(3),
    "high_value_acknowledged_at" TIMESTAMP(3),
    "high_value_ack_method" "HighValueAckMethod",
    "delivery_address" TEXT NOT NULL,
    "delivery_city" TEXT NOT NULL,
    "eta_minutes" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "invalidated_at" TIMESTAMP(3),
    "invalidation_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "confirmation_id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'placed',
    "subtotal" INTEGER NOT NULL,
    "delivery_fee" INTEGER NOT NULL,
    "taxes" INTEGER NOT NULL,
    "total_amount" INTEGER NOT NULL,
    "high_value_confirmed_at" TIMESTAMP(3),
    "delivery_address" TEXT NOT NULL,
    "delivery_city" TEXT NOT NULL,
    "eta_minutes" INTEGER NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "dish_id" TEXT NOT NULL,
    "restaurant_id" TEXT NOT NULL,
    "dish_name" TEXT NOT NULL,
    "veg_type" "VegType" NOT NULL,
    "jain_friendly" BOOLEAN NOT NULL,
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "unit_price" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "line_total" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_city_is_eval_user_idx" ON "users"("city", "is_eval_user");

-- CreateIndex
CREATE INDEX "restaurants_city_is_open_cuisine_rating_idx" ON "restaurants"("city", "is_open", "cuisine", "rating");

-- CreateIndex
CREATE INDEX "restaurants_city_is_open_price_band_idx" ON "restaurants"("city", "is_open", "price_band");

-- CreateIndex
CREATE INDEX "restaurants_name_idx" ON "restaurants"("name");

-- CreateIndex
CREATE INDEX "dishes_restaurant_id_veg_type_jain_friendly_price_idx" ON "dishes"("restaurant_id", "veg_type", "jain_friendly", "price");

-- CreateIndex
CREATE INDEX "dishes_restaurant_id_name_idx" ON "dishes"("restaurant_id", "name");

-- CreateIndex
CREATE INDEX "dishes_restaurant_id_spice_level_idx" ON "dishes"("restaurant_id", "spice_level");

-- CreateIndex
CREATE INDEX "dishes_restaurant_id_rating_idx" ON "dishes"("restaurant_id", "rating");

-- CreateIndex
CREATE INDEX "dishes_allergens_idx" ON "dishes" USING GIN ("allergens");

-- CreateIndex
CREATE UNIQUE INDEX "dishes_id_restaurant_id_key" ON "dishes"("id", "restaurant_id");

-- CreateIndex
CREATE UNIQUE INDEX "carts_user_id_key" ON "carts"("user_id");

-- CreateIndex
CREATE INDEX "carts_restaurant_id_idx" ON "carts"("restaurant_id");

-- CreateIndex
CREATE UNIQUE INDEX "carts_id_restaurant_id_key" ON "carts"("id", "restaurant_id");

-- CreateIndex
CREATE INDEX "cart_items_cart_id_idx" ON "cart_items"("cart_id");

-- CreateIndex
CREATE INDEX "cart_items_dish_id_idx" ON "cart_items"("dish_id");

-- CreateIndex
CREATE INDEX "cart_items_restaurant_id_idx" ON "cart_items"("restaurant_id");

-- CreateIndex
CREATE UNIQUE INDEX "cart_items_cart_id_dish_id_key" ON "cart_items"("cart_id", "dish_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmations_high_value_challenge_token_hash_key" ON "order_confirmations"("high_value_challenge_token_hash");

-- CreateIndex
CREATE INDEX "order_confirmations_user_id_created_at_idx" ON "order_confirmations"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "order_confirmations_user_id_used_at_invalidated_at_expires__idx" ON "order_confirmations"("user_id", "used_at", "invalidated_at", "expires_at");

-- CreateIndex
CREATE INDEX "order_confirmations_cart_snapshot_hash_idx" ON "order_confirmations"("cart_snapshot_hash");

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmations_order_consistency_key" ON "order_confirmations"("id", "user_id", "restaurant_id", "subtotal", "delivery_fee", "taxes", "total_amount");

-- CreateIndex
CREATE UNIQUE INDEX "orders_confirmation_id_key" ON "orders"("confirmation_id");

-- CreateIndex
CREATE INDEX "orders_user_id_created_at_idx" ON "orders"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_user_id_status_idx" ON "orders"("user_id", "status");

-- CreateIndex
CREATE INDEX "orders_restaurant_id_created_at_idx" ON "orders"("restaurant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "orders_confirmation_consistency_key" ON "orders"("confirmation_id", "user_id", "restaurant_id", "subtotal", "delivery_fee", "taxes", "total_amount");

-- CreateIndex
CREATE UNIQUE INDEX "orders_id_restaurant_id_key" ON "orders"("id", "restaurant_id");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_dish_id_idx" ON "order_items"("dish_id");

-- CreateIndex
CREATE INDEX "order_items_restaurant_id_idx" ON "order_items"("restaurant_id");

-- AddForeignKey
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_restaurant_id_fkey" FOREIGN KEY ("cart_id", "restaurant_id") REFERENCES "carts"("id", "restaurant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_dish_id_restaurant_id_fkey" FOREIGN KEY ("dish_id", "restaurant_id") REFERENCES "dishes"("id", "restaurant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_confirmation_consistency_fkey" FOREIGN KEY ("confirmation_id", "user_id", "restaurant_id", "subtotal", "delivery_fee", "taxes", "total_amount") REFERENCES "order_confirmations"("id", "user_id", "restaurant_id", "subtotal", "delivery_fee", "taxes", "total_amount") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_restaurant_id_fkey" FOREIGN KEY ("order_id", "restaurant_id") REFERENCES "orders"("id", "restaurant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_dish_id_restaurant_id_fkey" FOREIGN KEY ("dish_id", "restaurant_id") REFERENCES "dishes"("id", "restaurant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- PostgreSQL CHECK constraints (appended to initial migration)
-- ============================================================================

-- users: lat/lng must either both be null (city-centre fallback) or both valid
ALTER TABLE "users"
  ADD CONSTRAINT "users_lat_lng_pair_check"
    CHECK (("lat" IS NULL) = ("lng" IS NULL)),
  ADD CONSTRAINT "users_lat_range_check"
    CHECK ("lat" IS NULL OR ("lat" BETWEEN -90 AND 90)),
  ADD CONSTRAINT "users_lng_range_check"
    CHECK ("lng" IS NULL OR ("lng" BETWEEN -180 AND 180)),
  ADD CONSTRAINT "users_default_budget_check"
    CHECK ("default_budget" IS NULL OR "default_budget" > 0);

-- restaurants: bounds matching dataset and domain contract
ALTER TABLE "restaurants"
  ADD CONSTRAINT "restaurants_price_band_check"
    CHECK ("price_band" BETWEEN 1 AND 4),
  ADD CONSTRAINT "restaurants_rating_check"
    CHECK ("rating" BETWEEN 0 AND 5),
  ADD CONSTRAINT "restaurants_open_minutes_check"
    CHECK ("open_start_minutes" BETWEEN 0 AND 1439 AND "open_end_minutes" BETWEEN 0 AND 1439),
  ADD CONSTRAINT "restaurants_lat_lng_check"
    CHECK ("lat" BETWEEN -90 AND 90 AND "lng" BETWEEN -180 AND 180);

-- dishes: spice_level allows 0..5 (dataset contains 430 dishes at 0)
ALTER TABLE "dishes"
  ADD CONSTRAINT "dishes_spice_level_check"
    CHECK ("spice_level" BETWEEN 0 AND 5),
  ADD CONSTRAINT "dishes_price_check"
    CHECK ("price" >= 0),
  ADD CONSTRAINT "dishes_prep_minutes_check"
    CHECK ("prep_minutes" >= 0),
  ADD CONSTRAINT "dishes_rating_check"
    CHECK ("rating" BETWEEN 0 AND 5);

-- cart_items: quantity must be positive
ALTER TABLE "cart_items"
  ADD CONSTRAINT "cart_items_quantity_check"
    CHECK ("quantity" >= 1);

-- order_confirmations: totals integrity & strict backend-managed high-value state
ALTER TABLE "order_confirmations"
  ADD CONSTRAINT "order_confirmations_amounts_check"
    CHECK ("subtotal" >= 0 AND "delivery_fee" >= 0 AND "taxes" >= 0 AND "total_amount" = "subtotal" + "delivery_fee" + "taxes"),
  ADD CONSTRAINT "order_confirmations_eta_check"
    CHECK ("eta_minutes" >= 0),
  ADD CONSTRAINT "order_confirmations_high_value_flag_check"
    CHECK ("requires_high_value_confirmation" = ("total_amount" > 2000)),
  ADD CONSTRAINT "order_confirmations_token_matches_flag_check"
    CHECK ("requires_high_value_confirmation" = ("high_value_challenge_token_hash" IS NOT NULL)),
  ADD CONSTRAINT "order_confirmations_no_ack_when_not_required_check"
    CHECK (
      "requires_high_value_confirmation" = true
      OR (
        "high_value_acknowledged_at" IS NULL
        AND "high_value_ack_method" IS NULL
        AND "high_value_challenge_token_hash" IS NULL
        AND "high_value_challenge_consumed_at" IS NULL
      )
    ),
  ADD CONSTRAINT "order_confirmations_high_value_ack_pair_check"
    CHECK (("high_value_acknowledged_at" IS NULL) = ("high_value_ack_method" IS NULL)),
  ADD CONSTRAINT "order_confirmations_high_value_ack_time_check"
    CHECK ("high_value_acknowledged_at" IS NULL OR "high_value_acknowledged_at" >= "created_at"),
  ADD CONSTRAINT "order_confirmations_user_ui_no_consumed_check"
    CHECK (
      "high_value_ack_method" IS DISTINCT FROM 'user_ui'
      OR "high_value_challenge_consumed_at" IS NULL
    ),
  ADD CONSTRAINT "order_confirmations_second_turn_token_check"
    CHECK (
      "high_value_ack_method" IS DISTINCT FROM 'second_turn_challenge'
      OR (
        "high_value_challenge_token_hash" IS NOT NULL
        AND "high_value_challenge_consumed_at" IS NOT NULL
      )
    ),
  ADD CONSTRAINT "order_confirmations_challenge_consumed_check"
    CHECK (
      "high_value_challenge_consumed_at" IS NULL
      OR (
        "high_value_challenge_token_hash" IS NOT NULL
        AND "high_value_acknowledged_at" IS NOT NULL
        AND "high_value_challenge_consumed_at" >= "created_at"
      )
    );

-- orders: totals integrity, high-value approval proof, and cancellation consistency
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_amounts_check"
    CHECK ("subtotal" >= 0 AND "delivery_fee" >= 0 AND "taxes" >= 0 AND "total_amount" = "subtotal" + "delivery_fee" + "taxes"),
  ADD CONSTRAINT "orders_eta_check"
    CHECK ("eta_minutes" >= 0),
  ADD CONSTRAINT "orders_high_value_confirmed_check"
    CHECK ("total_amount" <= 2000 OR "high_value_confirmed_at" IS NOT NULL),
  ADD CONSTRAINT "orders_cancelled_at_check"
    CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL));

-- order_items: immutable line math integrity
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_values_check"
    CHECK ("quantity" >= 1 AND "unit_price" >= 0 AND "line_total" = "unit_price" * "quantity");
