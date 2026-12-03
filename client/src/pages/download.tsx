import { PRODUCTION_APP_URL, productionAppUrl } from "@shared/production-urls.js";
import ContextualDownload from "@/components/contextual-download";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Download, ArrowLeft, CheckCircle } from "lucide-react";
import { useLocation } from "wouter";
import Sidebar from "@/components/layout/sidebar";
import TopNav from "@/components/layout/top-nav";

export default function DownloadPage() {
  const [, navigate] = useLocation();
  return (
    <>
    <Sidebar />
    <TopNav title="Download FactorFlux" group="Workspace" neu />
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="container mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex items-center gap-4 mb-8">
          <Button 
            variant="outline" 
            data-nav-href="/"
            onClick={() => navigate("/")}
            className="flex items-center gap-2"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Button>
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Download FactorFlux</h1>
            <p className="text-gray-600">Get FactorFlux on your device for the best experience</p>
          </div>
        </div>

        {/* Main Download Section */}
        <div className="max-w-4xl mx-auto space-y-8">
          {/* Contextual Download */}
          <ContextualDownload showAllOptions={true} />

          {/* Benefits Section */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-green-600" />
                Why Choose Desktop App?
              </CardTitle>
              <CardDescription>
                Enhanced performance and features when you download FactorFlux
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid md:grid-cols-2 gap-6">
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-6 h-6 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                      <CheckCircle className="h-4 w-4 text-green-600" />
                    </div>
                    <div>
                      <h3 className="font-medium">Faster Performance</h3>
                      <p className="text-sm text-muted-foreground">
                        Native launcher provides quicker startup times and smoother interactions
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="w-6 h-6 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                      <CheckCircle className="h-4 w-4 text-green-600" />
                    </div>
                    <div>
                      <h3 className="font-medium">Desktop Integration</h3>
                      <p className="text-sm text-muted-foreground">
                        Create true desktop shortcuts and integrate with your workflow
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="w-6 h-6 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                      <CheckCircle className="h-4 w-4 text-green-600" />
                    </div>
                    <div>
                      <h3 className="font-medium">Professional Experience</h3>
                      <p className="text-sm text-muted-foreground">
                        Dedicated app window feels more like native desktop software
                      </p>
                    </div>
                  </div>
                </div>
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-6 h-6 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                      <CheckCircle className="h-4 w-4 text-green-600" />
                    </div>
                    <div>
                      <h3 className="font-medium">Easy Setup</h3>
                      <p className="text-sm text-muted-foreground">
                        Simple portable installers - no complex installation process
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="w-6 h-6 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                      <CheckCircle className="h-4 w-4 text-green-600" />
                    </div>
                    <div>
                      <h3 className="font-medium">Cross-Platform</h3>
                      <p className="text-sm text-muted-foreground">
                        Works reliably on Windows, macOS, and Linux systems
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="w-6 h-6 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                      <CheckCircle className="h-4 w-4 text-green-600" />
                    </div>
                    <div>
                      <h3 className="font-medium">Same Data</h3>
                      <p className="text-sm text-muted-foreground">
                        Desktop app connects to the same database as web version
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Quick Start Guide */}
          <Card>
            <CardHeader>
              <CardTitle>Quick Start Guide</CardTitle>
              <CardDescription>
                Get up and running with FactorFlux in minutes
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex items-start gap-4">
                  <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0">
                    <span className="text-sm font-semibold text-blue-600">1</span>
                  </div>
                  <div>
                    <h3 className="font-medium">Download for your platform</h3>
                    <p className="text-sm text-muted-foreground">
                      Click the recommended download button above, or choose your specific platform
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-4">
                  <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0">
                    <span className="text-sm font-semibold text-blue-600">2</span>
                  </div>
                  <div>
                    <h3 className="font-medium">Extract the archive</h3>
                    <p className="text-sm text-muted-foreground">
                      Use your operating system's built-in tools to extract the .tar.gz file
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-4">
                  <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0">
                    <span className="text-sm font-semibold text-blue-600">3</span>
                  </div>
                  <div>
                    <h3 className="font-medium">Run the launcher</h3>
                    <p className="text-sm text-muted-foreground">
                      Double-click the startup script, and FactorFlux will open in your browser
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-4">
                  <div className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0">
                    <CheckCircle className="h-4 w-4 text-green-600" />
                  </div>
                  <div>
                    <h3 className="font-medium">You're ready!</h3>
                    <p className="text-sm text-muted-foreground">
                      Sign in with your credentials and start managing your freight factoring workflow
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Support */}
          <Card>
            <CardHeader>
              <CardTitle>Need Help?</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col sm:flex-row gap-4">
                <Button
                  variant="outline"
                  onClick={() => window.open(productionAppUrl("/api/desktop/download/guide"), '_blank', 'noopener,noreferrer')}
                  className="flex items-center gap-2"
                >
                  <Download className="h-4 w-4" />
                  Download Installation Guide
                </Button>
                <Button
                  variant="outline"
                  onClick={() => window.location.href = PRODUCTION_APP_URL}
                  className="flex items-center gap-2"
                >
                  Use Web Version Instead
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
    </>
  );
}