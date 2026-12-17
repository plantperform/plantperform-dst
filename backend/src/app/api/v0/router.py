from fastapi import APIRouter

from app.api.v0.auth import router as auth_router
from app.api.v0.economics import router as economics_router
from app.api.v0.farm_fields import router as farm_fields_router
from app.api.v0.farms import router as farms_router
from app.api.v0.field_aliases import router as field_aliases_router
from app.api.v0.healthz import router as healthz_router
from app.api.v0.kystvandoplande import router as kystvandoplande_router
from app.api.v0.mars import router as mars_router
from app.api.v0.registry import router as registry_router
from app.api.v0.rotation_candidates import router as rotation_candidates_router
from app.api.v0.saedskifte import router as saedskifte_router
from app.api.v0.simulations import router as simulations_router

router = APIRouter()
router.include_router(auth_router)
router.include_router(economics_router)
router.include_router(healthz_router)
router.include_router(farms_router)
router.include_router(farm_fields_router)
router.include_router(field_aliases_router)
router.include_router(registry_router)
router.include_router(kystvandoplande_router)
router.include_router(mars_router)
router.include_router(rotation_candidates_router)
router.include_router(simulations_router)
router.include_router(saedskifte_router)
