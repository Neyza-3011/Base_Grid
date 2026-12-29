import { Router, Request, Response } from "express";
import { authenticate, requireRole } from "../middleware/auth";
import { db } from "../db";
import { asyncHandler } from "../async-handler";
import { AssetService, VALID_ASSET_STATUSES, VALID_ASSET_TYPES } from "../services/asset.service";
import { requirePlanFeature } from "../middleware/plan-entitlements";
import {
  AssetRecord,
  AssetResponse,
  AssetStatus,
  AssetType,
  CreateAssetInput,
  UpdateAssetInput,
  UserRole,
} from "../types";

export const assetsRouter = Router();
const assetService = new AssetService(db);

const READ_ROLES: UserRole[] = [
  "owner",
  "admin",
  "responsabile_tecnico",
  "dispatcher",
  "technician",
  "commerciale",
  "amministrazione",
  "superadmin",
];

const WRITE_ROLES: UserRole[] = [
  "owner",
  "admin",
  "responsabile_tecnico",
  "dispatcher",
  "commerciale",
  "amministrazione",
  "superadmin",
];

/**
 * Format AssetRecord to AssetResponse (removing internal companyId)
 */
function toAssetResponse(record: AssetRecord): AssetResponse {
  const { companyId, ...rest } = record;
  return rest;
}

/**
 * GET /api/v1/assets
 * Lists assets for the authenticated company with optional filters
 */
assetsRouter.get(
  "/",
  authenticate,
  requireRole(READ_ROLES),
  requirePlanFeature("assetRegister"),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    if (!req.user || !req.user.companyId) {
      res.status(401).json({ detail: "Azienda non trovata." });
      return;
    }

    const scalarQueryKeys = ["search", "customerId", "locationId", "assetType", "status", "activeOnly"] as const;
    if (scalarQueryKeys.some((key) => req.query[key] !== undefined && typeof req.query[key] !== "string")) {
      res.status(400).json({ detail: "I parametri di filtro devono essere valori singoli." });
      return;
    }

    const search = req.query.search as string | undefined;
    const customerId = req.query.customerId as string | undefined;
    const locationId = req.query.locationId as string | undefined;
    if (search !== undefined && search.length > 255) {
      res.status(400).json({ detail: "Il parametro search non può superare 255 caratteri." });
      return;
    }
    if ([customerId, locationId].some((value) => value !== undefined && value.length > 100)) {
      res.status(400).json({ detail: "Gli identificativi dei filtri non possono superare 100 caratteri." });
      return;
    }
    const assetType = req.query.assetType as AssetType | undefined;
    const status = req.query.status as AssetStatus | undefined;
    const activeOnlyRaw = req.query.activeOnly as string | undefined;

    if (assetType !== undefined && !VALID_ASSET_TYPES.includes(assetType)) {
      res.status(400).json({ detail: "Tipo impianto non valido." });
      return;
    }
    if (status !== undefined && !VALID_ASSET_STATUSES.includes(status)) {
      res.status(400).json({ detail: "Stato impianto non valido." });
      return;
    }
    if (activeOnlyRaw !== undefined && activeOnlyRaw !== "true" && activeOnlyRaw !== "false") {
      res.status(400).json({ detail: "Parametro activeOnly non valido: usare true o false." });
      return;
    }
    const activeOnly = activeOnlyRaw !== "false";
    const rawLimit = req.query.limit;
    let limit = 200;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit)) {
        res.status(400).json({ detail: "Parametro limit non valido: usare un intero positivo." });
        return;
      }
      const parsedLimit = Number(rawLimit);
      if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
        res.status(400).json({ detail: "Parametro limit non valido: usare un intero positivo." });
        return;
      }
      limit = Math.min(parsedLimit, 500);
    }

    const assets = await assetService.getAssets(req.user.companyId, {
      search,
      customerId,
      locationId,
      assetType,
      status,
      activeOnly,
      limit,
    });

    res.status(200).json(assets.map(toAssetResponse));
  })
);

/**
 * POST /api/v1/assets
 * Creates a new asset/equipment in a location
 */
assetsRouter.post(
  "/",
  authenticate,
  requireRole(WRITE_ROLES),
  requirePlanFeature("assetRegister"),
  requirePlanFeature("assetRegister"),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    if (!req.user || !req.user.companyId) {
      res.status(401).json({ detail: "Azienda non trovata." });
      return;
    }

    const input: CreateAssetInput = req.body;
    const asset = await assetService.createAsset(req.user.companyId, input);
    res.status(201).json(toAssetResponse(asset));
  })
);

/**
 * GET /api/v1/assets/:id
 * Gets a specific asset by id
 */
assetsRouter.get(
  "/:id",
  authenticate,
  requireRole(READ_ROLES),
  requirePlanFeature("assetRegister"),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    if (!req.user || !req.user.companyId) {
      res.status(401).json({ detail: "Azienda non trovata." });
      return;
    }

    const asset = await assetService.getAssetById(req.user.companyId, req.params.id);
    res.status(200).json(toAssetResponse(asset));
  })
);

/**
 * PUT /api/v1/assets/:id
 * Updates a specific asset
 */
assetsRouter.put(
  "/:id",
  authenticate,
  requireRole(WRITE_ROLES),
  requirePlanFeature("assetRegister"),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    if (!req.user || !req.user.companyId) {
      res.status(401).json({ detail: "Azienda non trovata." });
      return;
    }

    const input: UpdateAssetInput = req.body;
    const asset = await assetService.updateAsset(req.user.companyId, req.params.id, input);
    res.status(200).json(toAssetResponse(asset));
  })
);

/**
 * POST /api/v1/assets/:id/archive
 * Archives an asset (isActive = false)
 */
assetsRouter.post(
  "/:id/archive",
  authenticate,
  requireRole(WRITE_ROLES),
  requirePlanFeature("assetRegister"),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    if (!req.user || !req.user.companyId) {
      res.status(401).json({ detail: "Azienda non trovata." });
      return;
    }

    const asset = await assetService.archiveAsset(req.user.companyId, req.params.id);
    res.status(200).json(toAssetResponse(asset));
  })
);

/**
 * POST /api/v1/assets/:id/reactivate
 * Reactivates an asset (isActive = true)
 */
assetsRouter.post(
  "/:id/reactivate",
  authenticate,
  requireRole(WRITE_ROLES),
  requirePlanFeature("assetRegister"),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    if (!req.user || !req.user.companyId) {
      res.status(401).json({ detail: "Azienda non trovata." });
      return;
    }

    const asset = await assetService.reactivateAsset(req.user.companyId, req.params.id);
    res.status(200).json(toAssetResponse(asset));
  })
);
