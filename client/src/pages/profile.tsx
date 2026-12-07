import { useState, useRef, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { NotificationCenter } from "@/components/notifications/notification-center";
import { StaffName } from "@/components/staff/AgentPresence";
import { updateUserProfileSchema, type UpdateUserProfile } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import Sidebar from "@/components/layout/sidebar";
import TopNav from "@/components/layout/top-nav";
import { Button, Input, Card, CardContent, CardDescription, CardHeader, CardTitle, SelectContent, SelectTrigger, AdminPageShell } from "@/components/admin-neu/adapters";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectItem, SelectValue } from "@/components/ui/select";
import { 
  User as UserIcon, 
  Camera, 
  Save, 
  Mail, 
  Phone, 
  Briefcase, 
  Building,
  Calendar,
  Shield,
  BadgeCheck,
} from "lucide-react";
import "@/components/admin-neu/admin-neu-page.css";

const departments = [
  "Operations",
  "Finance", 
  "Sales",
  "Customer Service",
  "IT",
  "Human Resources",
  "Management",
  "Other"
];

const jobTitles = [
  "System Administrator",
  "Account Manager",
  "Operations Manager", 
  "Finance Manager",
  "Customer Service Representative",
  "Sales Representative",
  "IT Administrator",
  "Dispatcher",
  "Administrative Assistant",
  "Vice President",
  "Director",
  "Chief Executive Officer",
  "Chief Technology Officer",
  "Chief Financial Officer",
  "Other"
];

export default function Profile() {
  const { user: authUser, checkAuth } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  // Fetch extended profile fields from DB
  const { data: profileData } = useQuery<any>({
    queryKey: ["/api/user/profile"],
    enabled: !!authUser,
  });

  // Merge auth context (always fresh) with extended DB fields
  const user = {
    id: authUser?.id ?? "",
    firstName: authUser?.firstName ?? profileData?.firstName ?? "",
    lastName: authUser?.lastName ?? profileData?.lastName ?? "",
    email: authUser?.email ?? authUser?.username ?? profileData?.email ?? "",
    role: authUser?.role ?? profileData?.role ?? "employee",
    profileImageUrl: authUser?.profileImageUrl ?? profileData?.profileImageUrl ?? "",
    verified: authUser?.verified ?? profileData?.verified ?? false,
    phone: profileData?.phone ?? null,
    jobTitle: profileData?.jobTitle ?? null,
    department: profileData?.department ?? null,
    createdAt: profileData?.createdAt ? new Date(profileData.createdAt) : null,
  };

  const form = useForm<UpdateUserProfile>({
    resolver: zodResolver(updateUserProfileSchema),
    defaultValues: {
      firstName: "",
      lastName: "",
      phone: "",
      jobTitle: "",
      department: "",
    },
  });

  // Populate form once real data is available
  useEffect(() => {
    if (authUser || profileData) {
      form.reset({
        firstName: authUser?.firstName ?? profileData?.firstName ?? "",
        lastName: authUser?.lastName ?? profileData?.lastName ?? "",
        phone: profileData?.phone ?? "",
        jobTitle: profileData?.jobTitle ?? "",
        department: profileData?.department ?? "",
      });
    }
  }, [authUser?.id, profileData?.id]);

  const updateProfile = useMutation({
    mutationFn: async (data: UpdateUserProfile) => {
      const response = await apiRequest("PATCH", "/api/user/profile", data);
      const text = await response.text();
      return text ? JSON.parse(text) : { success: true };
    },
    onSuccess: () => {
      toast({ title: "Profile Updated", description: "Your profile has been updated successfully." });
      queryClient.invalidateQueries({ queryKey: ["/api/user/profile"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/verify"] });
      checkAuth();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to update profile", variant: "destructive" });
    },
  });

  const uploadProfileImage = useMutation({
    mutationFn: async (file: File) => {
      setIsUploadingImage(true);
      const formData = new FormData();
      formData.append("profileImage", file);
      const response = await fetch("/api/user/profile-image", {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to upload image");
      return response.json();
    },
    onSuccess: () => {
      toast({ title: "Profile Image Updated", description: "Your profile image has been updated successfully." });
      setIsUploadingImage(false);
      // Refresh auth context and profile data — no page reload needed
      queryClient.invalidateQueries({ queryKey: ["/api/auth/verify"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/profile"] });
      checkAuth();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to upload image", variant: "destructive" });
      setIsUploadingImage(false);
    },
  });

  const onSubmit = (data: UpdateUserProfile) => { updateProfile.mutate(data); };

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Invalid File Type", description: "Please select an image file (JPEG, PNG, GIF).", variant: "destructive" });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: "File Too Large", description: "Please select an image smaller than 5MB.", variant: "destructive" });
      return;
    }
    uploadProfileImage.mutate(file);
  };

  const triggerImageUpload = () => { fileInputRef.current?.click(); };

  return (
    <div className="ff-admin-page flex min-h-[100dvh] bg-[#e0e0e0]">
      <Sidebar />
      <div className="flex-1 flex flex-col overflow-hidden">
        <TopNav 
          title="Profile & Settings" 
          subtitle="Manage your personal information and account preferences"
        />
        <AdminPageShell className="flex-1 overflow-y-auto !min-h-0 p-6">
          <div className="max-w-4xl mx-auto space-y-6">
        <Card>
          <CardHeader><CardTitle>Notifications</CardTitle><CardDescription>Device delivery and persistent account updates.</CardDescription></CardHeader>
          <CardContent><NotificationCenter key={authUser?.id} accountKey={`staff:${authUser?.id}`} /></CardContent>
        </Card>
        {/* Profile Header */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserIcon className="w-5 h-5" />
              Profile Information
            </CardTitle>
            <CardDescription>
              Update your personal information and account settings
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-start space-x-6">
              {/* Profile Image */}
              <div className="flex flex-col items-center space-y-3">
                <Avatar className="w-24 h-24">
                  <AvatarImage 
                    src={user.profileImageUrl || `https://ui-avatars.com/api/?name=${user.firstName}+${user.lastName}&background=3B82F6&color=fff`} 
                    alt={`${user.firstName} ${user.lastName}`}
                    className="object-cover"
                  />
                  <AvatarFallback className="text-lg">
                    {user.firstName?.[0]}{user.lastName?.[0]}
                  </AvatarFallback>
                </Avatar>
                
                {/* Name and Job Title */}
                <div className="text-center space-y-1">
                  <div className="flex items-center justify-center gap-2">
                    <h3 className="text-lg font-semibold text-[#333]">
                      <StaffName userId={user.id}>{user.firstName} {user.lastName}</StaffName>
                    </h3>
                    {user.verified && (
                      <BadgeCheck className="h-5 w-5 flex-shrink-0 text-[#168d99]" />
                    )}
                  </div>
                  {user.jobTitle && (
                    <p className="text-sm text-[#666]">
                      {user.jobTitle}
                    </p>
                  )}
                </div>
                
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={triggerImageUpload}
                  disabled={isUploadingImage}
                  className="flex items-center gap-1"
                >
                  <Camera className="w-4 h-4" />
                  {isUploadingImage ? "Uploading..." : "Change Photo"}
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                />
              </div>

              {/* Account Info */}
              <div className="flex-1 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label className="flex items-center gap-1 text-sm font-medium text-[#666]">
                      <Mail className="w-4 h-4" />
                      Email Address
                    </Label>
                    <p className="mt-1 text-sm text-[#333]">{user.email}</p>
                    <p className="text-xs text-[#777]">Email cannot be changed</p>
                  </div>
                  <div>
                    <Label className="flex items-center gap-1 text-sm font-medium text-[#666]">
                      <Shield className="w-4 h-4" />
                      Role
                    </Label>
                    <p className="mt-1 text-sm capitalize text-[#333]">{user.role}</p>
                    <p className="text-xs text-[#777]">Role is managed by administrators</p>
                  </div>
                </div>
                <div>
                  <Label className="flex items-center gap-1 text-sm font-medium text-[#666]">
                    <Calendar className="w-4 h-4" />
                    Member Since
                  </Label>
                  <p className="mt-1 text-sm text-[#333]">
                    {user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-US', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric'
                    }) : 'Unknown'}
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Edit Profile Form */}
        <Card>
          <CardHeader>
            <CardTitle>Personal Information</CardTitle>
            <CardDescription>
              Update your personal details and contact information
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <FormField
                    control={form.control}
                    name="firstName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>First Name</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter your first name" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="lastName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Last Name</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter your last name" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="flex items-center gap-1">
                        <Phone className="w-4 h-4" />
                        Phone Number
                      </FormLabel>
                      <FormControl>
                        <Input 
                          placeholder="Enter your phone number" 
                          {...field} 
                          value={field.value || ""} 
                        />
                      </FormControl>
                      <FormDescription>
                        Optional. Used for important account notifications.
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <FormField
                    control={form.control}
                    name="jobTitle"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="flex items-center gap-1">
                          <Briefcase className="w-4 h-4" />
                          Job Title
                        </FormLabel>
                        <Select onValueChange={field.onChange} value={field.value || ""}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select your job title" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {jobTitles.map((title) => (
                              <SelectItem key={title} value={title}>
                                {title}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="department"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="flex items-center gap-1">
                          <Building className="w-4 h-4" />
                          Department
                        </FormLabel>
                        <Select onValueChange={field.onChange} value={field.value || ""}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select your department" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {departments.map((dept) => (
                              <SelectItem key={dept} value={dept}>
                                {dept}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <Separator />

                <div className="flex justify-end space-x-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => form.reset()}
                  >
                    Reset
                  </Button>
                  <Button 
                    type="submit" 
                    disabled={updateProfile.isPending}
                    className="flex items-center gap-1"
                  >
                    <Save className="w-4 h-4" />
                    {updateProfile.isPending ? "Saving..." : "Save Changes"}
                  </Button>
                </div>
              </form>
            </Form>
          </CardContent>
        </Card>
      </div>
        </AdminPageShell>
      </div>
    </div>
  );
}