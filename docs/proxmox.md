# Upgrade standalone Beacon on Proxmox

Run these commands in Bash **inside the VM or LXC that runs Docker**. Use the same Docker account and context as the current installation. Keep the terminal open between steps. If a command fails, stop and investigate before continuing.

## 1. Check the release and the existing container

Wait for the [Release workflow](https://github.com/imaginary-fren/beacon/actions/workflows/release.yml) to publish a [release](https://github.com/imaginary-fren/beacon/releases) that includes the publishing fix. Use its tag, for example `v1.55.0`. The inherited `v1.54.9` tag marks the previous source version only. This fork does not backfill old images.

```bash
docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
read -rp 'Current Beacon container name: ' name
read -rp 'Published GitHub release tag: ' tag
image="ghcr.io/imaginary-fren/beacon:${tag#v}"
docker pull "$image"
docker image inspect "$image" --format '{{.Id}} {{.RepoDigests}}'
docker inspect -f 'auto-remove={{.HostConfig.AutoRemove}} network={{.HostConfig.NetworkMode}} restart={{json .HostConfig.RestartPolicy}} ports={{json .HostConfig.PortBindings}}' "$name"
docker inspect -f '{{range .Mounts}}{{println .Type .Name .Source "->" .Destination "rw=" .RW}}{{end}}' "$name"
```

For a private package, run `docker login ghcr.io -u imaginary-fren` and enter a [classic token with read:packages](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) at the password prompt, then repeat the pull. The workflow uses its own `GITHUB_TOKEN`. Keep registry credentials out of Beacon’s environment.

These commands cover a regular container with **auto-remove=false**, a bridge network, port 3000 and a writable volume or bind mount at `/data`. If auto-remove is true, **do not stop it** until you have separately backed up its files and recorded its launch options. If you set `BEACON_DATA`, substitute that path for `/data` throughout. Record the actual host IP and port, network, restart policy, extra ports, labels and any other custom flags from the original launch command. Keep the same browser URL and browser storage.

## 2. Back up before replacing the container

Pause any updater and stop any separate Beacon MCP writer. The backup includes secrets. Keep it private and outside the data mount. Use your original environment file if available. The generated file works for single-line values and includes old image defaults, which you can review locally.

```bash
umask 077
backup=$(mktemp -d "$HOME/beacon-backup.XXXXXXXX")
echo "$backup"
docker inspect "$name" > "$backup/container.json"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$name" > "$backup/beacon.env"
docker inspect -f '{{.Image}}' "$name" > "$backup/image-id"
docker stop "$name"
mkdir "$backup/data"
docker cp -a "$name:/data/." "$backup/data/"
du -sh "$backup/data"
ls -A "$backup/data"
```

Confirm your existing files are present and copy the backup to secure storage. If the backup fails, restart the unchanged container with `docker start "$name"`. A guest snapshot alone may omit externally mounted storage.

## 3. Start the published image

The example uses `-p 3000:3000` on a trusted LAN. Match your existing binding exactly, including any restricted IP such as `127.0.0.1:3300:3000`. Adjust the restart policy, network and any other custom flags before running. Keep `SUPERVISOR_TOKEN` unset and omit `--init` so the image’s s6 process remains PID 1.

```bash
old="$name-before-$(date +%s)"
docker update --restart=no "$name"
docker rename "$name" "$old"
echo "$old" > "$backup/old-name"
docker run -d --name "$name" --restart unless-stopped \
  -p 3000:3000 --env-file "$backup/beacon.env" \
  --volumes-from "$old" "$image"
```

[`--volumes-from`](https://docs.docker.com/reference/cli/docker/container/run/#mount-volumes-from-container) reuses the previous container’s mounts. **If there was no mount for the data directory**, create a separate working copy first with `cp -a "$backup/data" "$backup/live-data"` and add `--mount "type=bind,src=$backup/live-data,dst=/data"` before `"$image"`. Keep that directory permanently or move it to your normal persistent storage before mounting it. Never mount your only backup as writable data.

```bash
docker inspect -f '{{.Config.Image}} {{.Image}} {{.State.Status}} {{.State.Health.Status}}' "$name"
docker inspect -f '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}' "$name"
docker logs --tail 50 "$name"
curl -fsS http://127.0.0.1:3000/ -o /dev/null
```

Use the actual host address and port for the HTTP check. Wait for `healthy` and compare the image ID and mounts with step 1. Keep logs private because they can show a pairing code. Open the usual URL, confirm the version in Settings and check family profiles, existing chores, balances, Adventure Mode, Reward Shop and Kids Mode on an authorised display. Restart with `docker restart "$name"` and confirm saved state persists before resuming other writers. Leave the previous container stopped.

## 4. Roll back if necessary

Never run both versions against the same live files. Older versions may not understand the managed Reward Shop data. Keep the upgraded data intact and start the previous image with a **separate copy** of the pre-upgrade backup. Restore your original network, port, restart and other mount options on the command below. Do not add a second mount at the data path.

```bash
docker update --restart=no "$name"
docker stop "$name"
docker rename "$name" "$name-upgraded-$(date +%s)"
cp -a "$backup/data" "$backup/rollback-data"
docker run -d --name "$name" --restart unless-stopped \
  -p 3000:3000 --env-file "$backup/beacon.env" \
  --mount "type=bind,src=$backup/rollback-data,dst=/data" \
  "$(cat "$backup/image-id")"
```

Keep the rollback directory while it is mounted. Repeat the health and data checks. Changes made after the backup remain in the upgraded storage.
