import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import Seo from "@/components/Seo";
import NotFound from "@/pages/not-found";
import Home from "@/pages/Home";
import Admin from "@/pages/Admin";
import RendezVous from "@/pages/RendezVous";
import Paiement from "@/pages/Paiement";
import MentionLegale from "@/components/mentionLegale";
import PolitiqueConfidentialite from "@/components/politiqueConfidentialite";

const queryClient = new QueryClient();

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/mentions-legales" component={MentionLegale} />
      <Route path="/politique-de-confidentialite" component={PolitiqueConfidentialite} />
      <Route path="/rendez-vous" component={RendezVous} />
      <Route path="/paiement" component={Paiement} />
      <Route path="/admin" component={Admin} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Seo />
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
