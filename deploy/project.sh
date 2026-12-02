# What deploy/deploy.sh and deploy/setup.sh need to know about this project.
NAME=auth-estv
SITE_URL=https://auth.estv.fr
SERVICES=(backend frontend)
HEALTH_SERVICE=frontend
HEALTH_URL=http://127.0.0.1/health
KEEP_FILES=()
