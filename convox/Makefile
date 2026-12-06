.PHONY: dev up down restart logs health backup clean setup

# ConvoCX Makefile

setup:
	@bash scripts/setup.sh

dev:
	@docker compose -f docker/docker-compose.yml up -d

dev-down:
	@docker compose -f docker/docker-compose.yml down

prod:
	@docker compose -f docker/docker-compose.prod.yml up -d

prod-down:
	@docker compose -f docker/docker-compose.prod.yml down

staging:
	@docker compose -f docker/docker-compose.prod.yml -f docker/docker-compose.staging.yml up -d

staging-down:
	@docker compose -f docker/docker-compose.prod.yml -f docker/docker-compose.staging.yml down

restart-prod:
	@docker compose -f docker/docker-compose.prod.yml down
	@docker compose -f docker/docker-compose.prod.yml up -d

logs:
	@docker compose -f docker/docker-compose.yml logs -f --tail=100 $(service)

prod-logs:
	@docker compose -f docker/docker-compose.prod.yml logs -f --tail=100 $(service)

health:
	@bash scripts/healthcheck.sh

backup:
	@bash scripts/backup.sh

backup-s3:
	@bash scripts/backup.sh s3

clean:
	@docker compose -f docker/docker-compose.yml down -v
	@docker compose -f docker/docker-compose.prod.yml down -v 2>/dev/null || true

ps:
	@docker compose -f docker/docker-compose.yml ps
