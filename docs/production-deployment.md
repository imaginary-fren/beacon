# Beacon production deployment guide

This is the routine process for implementing a GitHub issue and deploying it to the standalone Beacon Docker VM on Proxmox.

## 1. Select an issue

Open [Beacon Issues](https://github.com/imaginary-fren/beacon/issues) and select a bug or enhancement. Confirm that its description and acceptance criteria are clear.

## 2. Instruct Codex

Open the Beacon repository in Codex and replace `NUMBER` in this prompt with the selected issue number:

> Implement GitHub issue #NUMBER in imaginary-fren/beacon. Review the issue and its acceptance criteria, create a dedicated branch from the latest main, implement the change, add appropriate tests, run tests and the production build, and verify each acceptance criterion. Open a pull request using Closes #NUMBER and provide a summary, test results, manual testing instructions and any outstanding risks. Do not merge or deploy without my approval.

## 3. Review and merge

Open [Pull Requests](https://github.com/imaginary-fren/beacon/pulls).

- Review the changes, acceptance criteria and test results.
- Confirm the required checks pass and resolve outstanding review findings.
- Check whether the release requires data migrations or configuration changes.
- Merge the approved pull request into `main`. Use the project's conventional commit conventions (for example, `feat:` for an enhancement or `fix:` for a bug fix), including the squash commit title when applicable.

## 4. Wait for a published release

Open [GitHub Actions](https://github.com/imaginary-fren/beacon/actions) and check the Release workflow for the merged change. Wait for a successful release that includes your change and verify the published image/release under [Releases](https://github.com/imaginary-fren/beacon/releases) and [Packages](https://github.com/imaginary-fren?tab=packages).

A successful workflow may decide no new release is needed (for example, documentation-only changes). Do not deploy until a new image containing the intended application change has been published. If a build fails, resolve the failure first.

## 5. Update the production server

Run these commands in the **Beacon Docker VM**, not the Proxmox host or a separate desktop computer.

The confirmed installation is `/home/bobby/apps/beacon/compose.yaml`, service `beacon`, image `ghcr.io/imaginary-fren/beacon:latest`.

Before updating, ensure a current, recoverable backup of persistent Beacon data exists. Keep the previous image version or digest for rollback and review any migration requirements. A copy of the Compose YAML alone is not a data backup.

```bash
cd /home/bobby/apps/beacon &&
docker compose pull beacon &&
docker compose up -d beacon &&
docker compose ps
```

Wait until the container is healthy. If necessary, run `docker compose ps` again and inspect recent logs:

```bash
docker compose logs --tail=50 beacon
```

If the pull or deployment fails, stop and investigate rather than continuing. Do not run `docker compose down -v` or remove persistent volumes. Keep existing ports, environment variables and volume mappings unchanged during routine updates. Do not share logs containing tokens or pairing codes.

## 6. Update the tablet

1. Refresh the Beacon page on the family tablet.
2. If it still displays the previous UI, close and reopen the browser or kiosk app.
3. Test the enhancement against its acceptance criteria.
4. Confirm the existing calendar, chore and reward functionality still works.

A routine web dashboard update does not require reinstalling the tablet application.

## If a release causes problems

Do not delete or reset the data. Pause further deployment, inspect the logs and identify the previously deployed image version/digest. Change the existing Compose image reference to that known-good version, pull it if available and recreate the Beacon service. Restore a consistent pre-upgrade data backup only if needed, particularly if a migration is not backwards-compatible; doing so may discard changes made after the backup. Verify the recovered service and tablet before resuming normal use.

## Quick checklist

- [ ] Issue selected and acceptance criteria confirmed.
- [ ] Codex implementation and tests completed.
- [ ] Pull request reviewed and merged.
- [ ] Release workflow successful and new image verified.
- [ ] Persistent data backed up and old version recorded.
- [ ] Docker container updated and healthy.
- [ ] Tablet refreshed and functionality tested.

For routine releases, there is no need to change the Compose YAML, clone the repository again, or build the application locally. This is a manual production update process, not an unattended update scheduler.
