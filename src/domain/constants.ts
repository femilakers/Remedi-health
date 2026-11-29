// Business constants. Keep in sync with supabase/migrations/20261128000200_functions.sql.

/** Minimum remaining shelf life (days) to list, approve or dispatch surplus. */
export const MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION = 30;
/** Window used to estimate average daily consumption for projected-unused estimates. */
export const CONSUMPTION_WINDOW_DAYS = 90;
/** Forecasting: fewer days of history than this => forecast unavailable. */
export const FORECAST_MIN_HISTORY_DAYS = 28;
/** Forecasting: fewer days of history than this => forecast is marked preliminary. */
export const FORECAST_FULL_HISTORY_DAYS = 84;
export const FORECAST_HORIZONS = [7, 30, 90] as const;

export const MEDICINE_CATEGORIES = [
  'Analgesic', 'Antibiotic', 'Antimalarial', 'Antihypertensive', 'Antidiabetic', 'Antiretroviral',
  'Vaccine', 'Oxytocic', 'Supplement', 'Antiemetic', 'Anticonvulsant', 'IV Fluid', 'Other',
] as const;

export const DOSAGE_FORMS = [
  'Tablet', 'Capsule', 'Syrup', 'Suspension', 'Injection', 'Infusion', 'Cream', 'Ointment',
  'Suppository', 'Inhaler', 'Drops', 'Powder', 'Other',
] as const;

export const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta',
  'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi',
  'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara',
] as const;
