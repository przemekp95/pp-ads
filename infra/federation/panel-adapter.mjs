export const active = () => location.pathname === "/";
export const access = async () => "panel";
export const login = async () => {
  throw Error("Use a new proof flow");
};
export async function logout() {
  const response = await fetch("/logout", {
    method: "POST",
    redirect: "error",
  });
  if (!response.ok) throw Error("Logout failed");
  location.replace("/signed-out");
}
