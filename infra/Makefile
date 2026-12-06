.PHONY: setup up down restart logs health backup clean sync sync-logs

# Marketing Stack Makefile

setup:
	@bash scripts/setup.sh

up:
	@docker compose up -d

down:
	@docker compose down

restart:
	@docker compose down && docker compose up -d

logs:
	@docker compose logs -f --tail=100 $(service)

health:
	@bash scripts/healthcheck.sh

backup:
	@bash scripts/backup.sh

sync:
	@bash scripts/sync-content-to-s3.sh

sync-logs:
	@tail -f ../logs/s3-content-sync.log

clean:
	@docker compose down -v
	@docker system prune -f
